// bs58 ships no TypeScript declarations; minimal typing for our use.
declare module "bs58" {
  export function encode(buffer: Uint8Array): string;
  export function decode(string: string): Uint8Array;
}
