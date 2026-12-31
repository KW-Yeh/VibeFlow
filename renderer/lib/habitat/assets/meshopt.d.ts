declare module 'three/addons/libs/meshopt_simplifier.module.js' {
  /** https://github.com/zeux/meshoptimizer/blob/master/js/README.md#simplifier */
  export const MeshoptSimplifier: {
    ready: Promise<void>
    simplify(indices: Uint32Array, positions: Float32Array, stride: number, targetIndexCount: number, targetError: number, flags?: ('LockBorder' | 'Prune')[]): [Uint32Array, number]
    simplifyWithAttributes(indices: Uint32Array, positions: Float32Array, stride: number, attributes: Float32Array, attributeStride: number, weights: number[], locks: Uint8Array | null, targetIndexCount: number, targetError: number, flags?: ('LockBorder' | 'Prune')[]): [Uint32Array, number]
  }
}
