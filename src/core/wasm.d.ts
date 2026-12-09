declare module '*.wasm' {
  const wasmModule: WebAssembly.Module;
  export {wasmModule as default};
}
