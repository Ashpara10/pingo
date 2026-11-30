declare module 'libheif-js/libheif-wasm/libheif-bundle.mjs' {
  interface HeifImage {
    get_width(): number; get_height(): number; is_primary(): boolean; free(): void;
    display(data: ImageData, callback: (data: ImageData | null) => void): void;
  }
  export default function initialize(): Promise<{
    HeifDecoder: new () => { decode(data: Uint8Array): HeifImage[] };
  }>;
}
