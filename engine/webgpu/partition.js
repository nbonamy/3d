// Streamed batches can change their visible indices even when their vertex
// buffers are static. Group them without reading the stream back to the CPU.
// As in render/batches.js each triangle has one material, on its first vertex.
// Each block saves 16 two-bit classifications and the two non-solid counts.
// An exclusive scan derives stable stream offsets, then scatter copies indices
// in their original order within each stream (important for blending).
const code = /* wgsl */ `
struct Parameters {
  first: u32,
  triangles: u32,
  stride: u32,
  alpha: u32,
  glass: u32,
  blend: u32,
}
@group(0) @binding(0) var<uniform> p: Parameters;
@group(0) @binding(1) var<storage, read> source: array<u32>;
@group(0) @binding(2) var<storage, read> pigment: array<vec4f>;
@group(0) @binding(3) var<storage, read_write> spans: array<vec4u>;
@group(0) @binding(4) var<storage, read_write> args: array<u32>;
@group(0) @binding(5) var<storage, read_write> packed: array<u32>;

const batch = 16u;
const lanes = 256u;
fn blocks() -> u32 { return (p.triangles + batch - 1u) / batch; }

@compute @workgroup_size(128)
fn classify(@builtin(global_invocation_id) id: vec3u) {
  let block = id.x;
  if (block >= blocks()) { return; }
  let start = block * batch;
  var counts = vec2u(0);
  var mask = 0u;
  for (var i = 0u; i < min(batch, p.triangles - start); i++) {
    let v = source[p.first + (start + i) * 3u];
    let kind = u32(pigment[v].a + .5) % p.stride;
    let x = u32(kind == p.alpha);
    let y = u32((kind == p.glass || kind == p.blend) && x == 0u);
    counts += vec2u(x, y);
    mask |= (x + 2u * y) << (i * 2u);
  }
  spans[block] = vec4u(counts, mask, 0u);
}

var<workgroup> prefix: array<vec2u, lanes>;
fn command(i: u32, start: u32, count: u32) {
  args[i] = count * 3u;
  args[i + 1u] = 1u;
  args[i + 2u] = start * 3u;
  args[i + 3u] = 0u;
  args[i + 4u] = 0u;
}
@compute @workgroup_size(lanes)
fn scan(@builtin(local_invocation_index) id: u32) {
  let count = blocks();
  let width = (count + lanes - 1u) / lanes;
  let start = id * width;
  let end = min(start + width, count);
  var sum = vec2u(0);
  for (var i = start; i < end; i++) { sum += spans[i].xy; }
  prefix[id] = sum;
  for (var stride = 1u; stride < lanes; stride *= 2u) {
    workgroupBarrier();
    var value = prefix[id];
    if (id >= stride) { value += prefix[id - stride]; }
    workgroupBarrier();
    prefix[id] = value;
  }
  workgroupBarrier();
  let total = prefix[lanes - 1u];
  let solid = p.triangles - total.x - total.y;
  if (id == 0u) {
    command(0u, 0u, solid);
    command(5u, solid, total.x);
    command(10u, solid + total.x, total.y);
  }
  var prev = prefix[id] - sum;
  for (var i = start; i < end; i++) {
    let record = spans[i];
    let offset = i * batch - prev.x - prev.y;
    spans[i] = vec4u(offset, solid + prev.x, solid + total.x + prev.y, record.z);
    prev += record.xy;
  }
}

@compute @workgroup_size(128)
fn scatter(@builtin(global_invocation_id) id: vec3u) {
  let block = id.x;
  if (block >= blocks()) { return; }
  let start = block * batch;
  let info = spans[block];
  var next = info.xyz;
  for (var i = 0u; i < min(batch, p.triangles - start); i++) {
    let bin = (info.w >> (i * 2u)) & 3u;
    let cursor = next[bin] * 3u;
    let src = p.first + (start + i) * 3u;
    packed[cursor] = source[src];
    packed[cursor + 1u] = source[src + 1u];
    packed[cursor + 2u] = source[src + 2u];
    next[bin]++;
  }
}
`

export async function makePartition(device) {
  const layouts = ['uniform', 'read-only-storage', 'read-only-storage', 'storage', 'storage', 'storage']
  const groupLayout = device.createBindGroupLayout({
    entries: layouts.map((type, binding) => ({ binding, visibility: GPUShaderStage.COMPUTE, buffer: { type } })),
  })
  const layout = device.createPipelineLayout({ bindGroupLayouts: [groupLayout] })
  const module = device.createShaderModule({ code, label: 'Surface groups' })
  const steps = await Promise.all(['classify', 'scan', 'scatter'].map(entryPoint =>
    device.createComputePipelineAsync({ label: entryPoint, layout, compute: { module, entryPoint } })))
  const cache = new WeakMap()
  const { UNIFORM, STORAGE, INDEX, INDIRECT, COPY_DST } = GPUBufferUsage
  const { maxStorageBufferBindingSize: limit } = device.limits
  function buffer(size, usage) { return device.createBuffer({ size, usage }) }
  return (encoder, geometry, upload, rules) => {
    const { index, attributes: { pigment }, drawRange: { start, count } } = geometry
    // Keep the original single-draw shader for small-index or unindexed
    // geometries, and for streams which exceed this device's binding limit.
    if (!(index?.array instanceof Uint32Array) || pigment.itemSize !== 4 ||
        index.array.byteLength > limit || pigment.array.byteLength > limit ||
        (geometry.instanceCount ?? 1) !== 1 || rules.blended?.length > 1) return
    const triangles = Math.floor(Math.min(count, index.count - start) / 3)
    if (triangles <= 0) return
    let record = cache.get(geometry)
    if (!record || record.index !== index || record.pigment !== pigment || record.rules !== rules) {
      const blocks = Math.ceil(index.count / 48)
      const params = buffer(32, UNIFORM | COPY_DST)
      const ranges = buffer(blocks * 16, STORAGE)
      const commands = buffer(3 * 20, STORAGE | INDIRECT)
      const packed = buffer(index.array.byteLength, STORAGE | INDEX)
      const inputs = [params, upload(index, true), upload(pigment), ranges, commands, packed]
      const group = device.createBindGroup({
        layout: groupLayout, entries: inputs.map((buffer, binding) => ({ binding, resource: { buffer } })),
      })
      record = { index, pigment, rules, params, group, packed, commands }
      cache.set(geometry, record)
    }
    if (record.version === index.version && record.color === pigment.version &&
        record.start === start && record.count === count) return record
    const groups = Math.ceil(triangles / (128 * 16))
    upload(index, true)
    upload(pigment)
    device.queue.writeBuffer(record.params, 0, new Uint32Array([
      start, triangles, rules.stride || 0xffffffff, rules.alpha, rules.glass ?? 0xffffffff,
      rules.blended?.[0] ?? 0xffffffff,
    ]))
    const pass = encoder.beginComputePass()
    pass.setBindGroup(0, record.group)
    for (let i = 0; i < steps.length; i++) {
      pass.setPipeline(steps[i])
      pass.dispatchWorkgroups(i === 1 ? 1 : groups)
    }
    pass.end()
    Object.assign(record, { version: index.version, color: pigment.version, start, count })
    return record
  }
}
