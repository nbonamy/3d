out vec3 P;
void main(){
    P=position;
    gl_Position=projectionMatrix*viewMatrix*vec4(P,1.);
}
