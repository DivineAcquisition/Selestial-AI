/*
 * The sky behind everything: Selestial's aura in Deep Plum at night, Cloud White by day. `day` is the radius of the
 * daylight that opens from the star; its edge glows. Drawn in WebGL and dithered, so long gradients do not band.
 */
window.Sky = (() => {
  const canvas = document.getElementById("sky");
  const gl = canvas.getContext("webgl", { preserveDrawingBuffer: true, antialias: false });
  if (!gl) throw new Error("WebGL is needed to draw the sky");
  const vs = "attribute vec2 p;void main(){gl_Position=vec4(p,0.,1.);}";
  const fs = `precision highp float;
uniform float t,day,glow,hue;uniform vec2 c,size;
float h(vec2 p){p=fract(p*vec2(123.34,456.21));p+=dot(p,p+45.32);return fract(p.x*p.y);}
float n(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(h(i),h(i+vec2(1,0)),f.x),mix(h(i+vec2(0,1)),h(i+vec2(1,1)),f.x),f.y);}
float fbm(vec2 p){float a=.5,s=0.;for(int i=0;i<4;i++){s+=a*n(p);p=p*2.03+7.1;a*=.5;}return s;}
float blob(vec2 p,vec2 q,vec2 r){vec2 d=(p-q)/r;return exp(-dot(d,d));}
void main(){
  vec2 uv=gl_FragCoord.xy/size;uv.y=1.-uv.y;
  vec2 p=vec2(uv.x*1.7778,uv.y);
  vec2 q=p+.22*vec2(fbm(p*1.3+t*.045),fbm(p*1.3+9.-t*.04))-.11;
  vec3 night=mix(vec3(.018,.015,.082),vec3(.066,.050,.205),smoothstep(.0,1.9,q.x));
  night+=vec3(.27,.17,.78)*blob(q,vec2(1.02+.08*sin(t*.21),.30),vec2(.60,.44))*(.62+.25*glow);
  night+=vec3(.62,.49,.98)*blob(q,vec2(1.93,.16+.05*sin(t*.17)),vec2(.34,.52))*.85;
  night+=vec3(.40,.24,.92)*blob(q,vec2(1.75,1.08),vec2(.48,.32))*.5;
  night+=vec3(.20,.10,.52)*blob(q,vec2(.05,1.05),vec2(.62,.36))*.55;
  night*=.80+.42*fbm(p*2.1+vec2(t*.03,0.));
  night*=1.-.42*pow(distance(uv,vec2(.5)),1.6);
  vec3 dayc=vec3(.973,.976,.990);
  dayc=mix(dayc,vec3(.885,.845,1.),.80*blob(q,vec2(1.42+.10*sin(t*.23+hue),.36),vec2(.62,.50)));
  dayc=mix(dayc,vec3(.930,.915,1.),.85*blob(q,vec2(.24,.92+.05*sin(t*.3)),vec2(.60,.42)));
  dayc=mix(dayc,vec3(.985,.930,.965),.55*blob(q,vec2(1.70,1.02),vec2(.40,.30)));
  float d=distance(gl_FragCoord.xy,vec2(c.x,size.y-c.y));
  float edge=60.+day*.10;
  float m=day<=0.?0.:smoothstep(day+edge*.35,day-edge*.65,d);
  vec3 col=mix(night,dayc,m);
  if(day>0.&&day<2300.){float k=exp(-pow((d-day)/(edge*.9),2.));col+=vec3(.66,.52,1.)*k*.85*(1.-day/2300.);}
  if(glow>0.){float g=exp(-d/(130.+260.*glow));col+=mix(vec3(.62,.48,1.),vec3(1.),g)*g*glow*(1.-m);}
  col+=(h(gl_FragCoord.xy+fract(t*7.13)*91.)-.5)*(2.6/255.);
  gl_FragColor=vec4(col,1.);
}`;
  const make = (type, src) => {
    const s = gl.createShader(type);
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
    return s;
  };
  const prog = gl.createProgram();
  gl.attachShader(prog, make(gl.VERTEX_SHADER, vs));
  gl.attachShader(prog, make(gl.FRAGMENT_SHADER, fs));
  gl.linkProgram(prog);
  gl.useProgram(prog);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.bindAttribLocation(prog, 0, "p");
  gl.vertexAttribPointer(gl.getAttribLocation(prog, "p"), 2, gl.FLOAT, false, 0, 0);
  const u = (name) => gl.getUniformLocation(prog, name);
  const loc = { t: u("t"), day: u("day"), glow: u("glow"), hue: u("hue"), c: u("c"), size: u("size") };
  return {
    draw(t, { day, glow, hue, cx, cy }) {
      gl.uniform1f(loc.t, t);
      gl.uniform1f(loc.day, day);
      gl.uniform1f(loc.glow, glow);
      gl.uniform1f(loc.hue, hue);
      gl.uniform2f(loc.c, cx, cy);
      gl.uniform2f(loc.size, canvas.width, canvas.height);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.finish();
    },
  };
})();
