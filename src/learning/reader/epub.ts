import { unzipSync, strFromU8 } from "fflate";
import { parseDocument, DomUtils } from "htmlparser2";
import type { AnyNode, Element } from "domhandler";
import { paginateBlocks, type ReaderBlock, type ReaderPage } from "./book-domain";

/** The archive is never mounted or executed; only text and local raster images escape. */
const MAX_INFLATED = 96 * 1024 * 1024;
const MAX_ENTRIES = 6000;
const HTML = /\.(xhtml|html|htm|xml|opf|ncx)$/iu;
const IMAGE = /\.(png|jpe?g|gif|webp)$/iu;
function safeMember(path: string): boolean {
  return (
    !path.startsWith("/") &&
    !path.includes("\\") &&
    !path.includes("\0") &&
    path
      .split("/")
      .every((p) => p !== ".." && p !== "__proto__" && p !== "constructor" && p !== "prototype")
  );
}
function resolveMember(base: string, href: string): string | null {
  let relative: string;
  try {
    relative = decodeURIComponent(href.split(/[?#]/u)[0] ?? "");
  } catch {
    return null;
  }
  if (!relative || relative.startsWith("/") || relative.includes(":") || relative.includes("\\"))
    return null;
  const parts = base.split("/").slice(0, -1);
  for (const part of relative.split("/")) {
    if (!part || part === ".") continue;
    if (part === "..") {
      if (!parts.length) return null;
      parts.pop();
    } else parts.push(part);
  }
  const path = parts.join("/");
  return safeMember(path) ? path : null;
}
const tag = (node: Element) => node.name.split(":").at(-1)?.toLowerCase() ?? "";
function elements(root: AnyNode, name: string): Element[] {
  return DomUtils.findAll((el) => tag(el) === name, DomUtils.getChildren(root));
}
function content(el: Element | undefined): string {
  return el ? DomUtils.textContent(el).replace(/\s+/gu, " ").trim() : "";
}
export function readEpub(
  bytes: Uint8Array,
  fallbackTitle: string,
): {
  title: string;
  author: string;
  pages: ReaderPage[];
  images: Map<string, Uint8Array>;
} {
  if (bytes.byteLength > 80 * 1024 * 1024) throw new Error("EPUB 超过 80 MB，暂不能安全导入。");
  let total = 0,
    entries = 0;
  const files = unzipSync(bytes, {
    filter: (file) => {
      entries++;
      if (entries > MAX_ENTRIES) throw new Error("EPUB 包含过多文件。");
      if (!safeMember(file.name)) throw new Error("EPUB 包含不安全的文件路径。");
      if (!HTML.test(file.name) && !IMAGE.test(file.name)) return false;
      if (file.originalSize > 12 * 1024 * 1024) throw new Error("EPUB 单章或图片过大。");
      total += file.originalSize;
      if (total > MAX_INFLATED) throw new Error("EPUB 解压大小过大。");
      return true;
    },
  });
  const load = (path: string) => {
    const data = Object.hasOwn(files, path) ? files[path] : undefined;
    if (!data) throw new Error("EPUB 缺少 " + path);
    return strFromU8(data);
  };
  const xml = (s: string) => parseDocument(s, { xmlMode: true });
  const container = xml(load("META-INF/container.xml"));
  const opf = elements(container, "rootfile")[0]?.attribs["full-path"];
  if (!opf || !safeMember(opf)) throw new Error("EPUB 缺少有效的书籍目录。");
  const pack = xml(load(opf));
  const title = content(elements(pack, "title")[0]) || fallbackTitle;
  const author = content(elements(pack, "creator")[0]);
  const manifest = new Map(elements(pack, "item").map((el) => [el.attribs.id, el.attribs.href]));
  const spine = elements(pack, "itemref").filter((el) => el.attribs.linear !== "no");
  if (!spine.length) throw new Error("EPUB 没有可读取的正文。");
  const pages: ReaderPage[] = [];
  const images = new Map<string, Uint8Array>();
  let imageCounter = 0;
  const imageNames = new Map<string, string>();
  for (const ref of spine) {
    const href = manifest.get(ref.attribs.idref);
    const path = href ? resolveMember(opf, href) : null;
    if (!path || !HTML.test(path)) throw new Error("EPUB 正文章节不可读取。");
    const doc = parseDocument(load(path), { decodeEntities: true });
    const body = elements(doc, "body")[0] ?? doc;
    const blocks: ReaderBlock[] = [];
    let text = "";
    let heading = false;
    const flush = () => {
      const clean = text.replace(/\s+/gu, " ").trim();
      if (clean) blocks.push({ kind: "text", text: clean, heading });
      text = "";
    };
    const walk = (node: AnyNode) => {
      if (node.type === "text") {
        text += node.data;
        return;
      }
      if (!DomUtils.isTag(node)) return;
      const name = tag(node);
      if (
        ["script", "style", "head", "noscript", "template", "iframe", "object", "svg"].includes(
          name,
        ) ||
        Object.hasOwn(node.attribs, "hidden") ||
        node.attribs["aria-hidden"] === "true"
      )
        return;
      if (name === "br") {
        text += " ";
        return;
      }
      if (name === "img") {
        flush();
        const source = resolveMember(path, node.attribs.src ?? "");
        const data =
          source && IMAGE.test(source) && Object.hasOwn(files, source) ? files[source] : undefined;
        const alt = node.attribs.alt ?? "";
        if (source && data && data.length <= 8 * 1024 * 1024) {
          let dest = imageNames.get(source);
          if (!dest) {
            dest = "image-" + ++imageCounter + "." + source.split(".").at(-1)?.toLowerCase();
            imageNames.set(source, dest);
            images.set(dest, data);
          }
          blocks.push({ kind: "image", path: dest, alt });
        } else if (alt) {
          blocks.push({ kind: "text", text: alt, heading: false });
        }
        return;
      }
      const boundary =
        /^(p|div|h[1-6]|li|blockquote|pre|section|article|tr|td|figure|figcaption)$/u.test(name);
      const oldHeading = heading;
      if (boundary) {
        flush();
        heading = /^h[1-6]$/u.test(name);
      }
      for (const child of DomUtils.getChildren(node)) walk(child);
      if (boundary) {
        flush();
        heading = oldHeading;
      }
    };
    for (const node of DomUtils.getChildren(body)) walk(node);
    flush();
    const chapter = blocks.find((b) => b.kind === "text" && b.heading);
    pages.push(
      ...paginateBlocks(
        blocks,
        chapter?.kind === "text" ? chapter.text.slice(0, 100) : "第 " + (pages.length + 1) + " 节",
      ),
    );
  }
  if (!pages.length) throw new Error("EPUB 没有可识别正文，可能已加密或是固定版式。");
  return { title, author, pages, images };
}
