import { requireOptionalNativeModule } from "expo-modules-core";

export type PdfPageText = Readonly<{ text: string; source: "text" | "ocr" }>;
type NativeReader = {
  pageCount(uri: string): Promise<number>;
  readPage(uri: string, index: number, language: string, forceOcr: boolean): Promise<PdfPageText>;
};
const native = requireOptionalNativeModule<NativeReader>("MiraBookReader");
export function requirePdfReader(): NativeReader {
  if (!native)
    throw new Error("PDF 文本提取与 OCR 需要 Mira 原生安装包（不是 Expo Go 或网页版）。");
  return native;
}
