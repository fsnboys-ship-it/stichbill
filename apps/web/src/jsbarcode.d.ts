declare module 'jsbarcode' {
  export default function JsBarcode(target: SVGSVGElement, value: string, options: {
    format: 'CODE128'; width: number; height: number; margin: number; displayValue: boolean;
  }): void;
}
