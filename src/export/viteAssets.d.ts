declare module '*.woff?url' {
  const url: string;
  export default url;
}

declare module '*.woff?inline' {
  const dataUrl: string;
  export default dataUrl;
}

declare module 'pdfjs-dist/build/pdf.worker.min.mjs?url' {
  const url: string;
  export default url;
}
