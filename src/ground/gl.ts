/** Shader compilation shared by the custom layers: typed uniform and attribute locations, loud failures. */

export interface GlProgram<U extends string, A extends string> {
  program: WebGLProgram;
  loc: Record<U, WebGLUniformLocation | null>;
  attr: Record<A, number>;
}

function shader(g: WebGL2RenderingContext, type: number, src: string): WebGLShader {
  const sh = g.createShader(type)!;
  g.shaderSource(sh, src);
  g.compileShader(sh);
  if (!g.getShaderParameter(sh, g.COMPILE_STATUS)) throw new Error(`shader: ${g.getShaderInfoLog(sh)}`);
  return sh;
}

export function compileProgram<U extends string, A extends string>(
  g: WebGL2RenderingContext,
  vertex: string,
  fragment: string,
  uniforms: readonly U[],
  attributes: readonly A[],
): GlProgram<U, A> {
  const program = g.createProgram();
  g.attachShader(program, shader(g, g.VERTEX_SHADER, vertex));
  g.attachShader(program, shader(g, g.FRAGMENT_SHADER, fragment));
  g.linkProgram(program);
  if (!g.getProgramParameter(program, g.LINK_STATUS)) throw new Error(`link: ${g.getProgramInfoLog(program)}`);
  return {
    program,
    loc: Object.fromEntries(uniforms.map((u) => [u, g.getUniformLocation(program, u)])) as Record<
      U,
      WebGLUniformLocation | null
    >,
    attr: Object.fromEntries(attributes.map((a) => [a, g.getAttribLocation(program, a)])) as Record<A, number>,
  };
}
