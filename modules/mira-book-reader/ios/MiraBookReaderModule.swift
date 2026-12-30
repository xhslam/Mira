import ExpoModulesCore
import Foundation
import PDFKit
import UIKit
import Vision

public final class MiraBookReaderModule: Module {
  private func document(_ uri: String) throws -> PDFDocument {
    guard let url = URL(string: uri), url.isFileURL,
          let documents = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask).first else {
      throw ReaderError.invalidFile
    }
    let root = documents.appendingPathComponent("mira-books").resolvingSymlinksInPath().standardizedFileURL.path
    let file = url.resolvingSymlinksInPath().standardizedFileURL
    guard file.path.hasPrefix(root + "/"), file.pathExtension.lowercased() == "pdf",
          let size = try file.resourceValues(forKeys: [.fileSizeKey]).fileSize, size > 0, size <= 250 * 1024 * 1024,
          let pdf = PDFDocument(url: file), !pdf.isLocked else { throw ReaderError.invalidFile }
    return pdf
  }

  public func definition() -> ModuleDefinition {
    Name("MiraBookReader")
    AsyncFunction("pageCount") { (uri: String) -> Int in
      try self.document(uri).pageCount
    }
    AsyncFunction("readPage") { (uri: String, index: Int, language: String, forceOcr: Bool) -> [String: String] in
      let pdf = try self.document(uri)
      guard index >= 0, index < pdf.pageCount, let page = pdf.page(at: index) else { throw ReaderError.invalidFile }
      if !forceOcr, let text = page.string, text.filter({ $0.isLetter || $0.isNumber }).count >= 12 && !text.contains("\u{FFFD}") {
        return ["text": text, "source": "text"]
      }
      let bounds = page.bounds(for: .cropBox)
      guard bounds.width > 0, bounds.height > 0 else { throw ReaderError.invalidFile }
      let scale = min(2.6, 2400 / max(bounds.width, bounds.height))
      let size = CGSize(width: max(1, bounds.width * scale), height: max(1, bounds.height * scale))
      let format = UIGraphicsImageRendererFormat()
      format.scale = 1
      format.opaque = true
      let image = page.thumbnail(of: size, for: .cropBox)
      let flattened = UIGraphicsImageRenderer(size: size, format: format).image { ctx in
        UIColor.white.setFill()
        ctx.fill(CGRect(origin: .zero, size: size))
        image.draw(in: CGRect(origin: .zero, size: size))
      }
      guard let cgImage = flattened.cgImage else { throw ReaderError.invalidFile }
      let request = VNRecognizeTextRequest()
      request.recognitionLevel = .accurate
      request.recognitionLanguages = language == "en" ? ["en-US"] : ["zh-Hans", "en-US"]
      request.usesLanguageCorrection = true
      try VNImageRequestHandler(cgImage: cgImage, options: [:]).perform([request])
      let lines = (request.results ?? []).compactMap { $0.topCandidates(1).first?.string }
      return ["text": lines.joined(separator: "\n"), "source": "ocr"]
    }
  }
  enum ReaderError: Error { case invalidFile }
}
