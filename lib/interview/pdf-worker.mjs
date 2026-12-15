// One process per document. Only pinned browser bundles and binary data enter
// the parser realm. No Node bindings, I/O callbacks, network imports or storage.
import { readFileSync } from 'node:fs';
import { connect } from 'node:net';
import { createRequire } from 'node:module';
import { createContext, runInContext } from 'node:vm';

// Check actual kernel enforcement before reading stdin. A refused connection
// or timeout would indicate a possible network path and must fail closed.
async function checkIsolation() {
  await new Promise((resolve, reject) => {
    const socket = connect({ host: '127.0.0.1', port: 1 });
    socket.once('error', (err) => {
      if (err.code === 'EPERM' || err.code === 'EACCES') resolve();
      else reject(Error());
    });
    socket.once('connect', () => {
      socket.destroy();
      reject(Error());
    });
  });
}

async function inspectStructure(bytes) {
  const check = (ok) => {
    if (!ok) throw Error();
  };
  check(
    typeof fetch === 'undefined' &&
      typeof WebSocket === 'undefined' &&
      typeof XMLHttpRequest === 'undefined' &&
      typeof WebAssembly === 'undefined' &&
      typeof Deno === 'undefined' &&
      typeof std === 'undefined' &&
      typeof process === 'undefined' &&
      typeof require === 'undefined',
  );
  const { PDFDocument, PDFDict, PDFStream, PDFName, PDFArray } = globalThis.PDFLib;
  const doc = await PDFDocument.load(bytes, { throwOnInvalidObject: true, updateMetadata: false });
  check(!doc.isEncrypted && doc.getPageCount() <= 10);
  // Neutralize simple profile hyperlinks before the renderer sees the document.
  // Only inert HTTPS and email targets without chains or alternate appearances
  // qualify. Discard the entire annotation and URI, never dereference it.
  let sanitized = false;
  for (const page of doc.getPages()) {
    const annotations = page.node.lookupMaybe(PDFName.of('Annots'), PDFArray);
    if (!annotations) continue;
    for (let i = annotations.size() - 1; i >= 0; i--) {
      const link = annotations.lookup(i, PDFDict);
      if (link.lookup(PDFName.of('Subtype'), PDFName).decodeText() !== 'Link') continue;
      check(!['AA', 'AP', 'Dest', 'JS', 'Next', 'OC'].some((k) => link.has(PDFName.of(k))));
      const action = link.lookupMaybe(PDFName.of('A'), PDFDict);
      if (action) {
        check(action.keys().every((k) => ['Type', 'S', 'URI'].includes(k.decodeText())));
        check(action.lookup(PDFName.of('S'), PDFName).decodeText() === 'URI');
        const target = action.lookup(PDFName.of('URI')).decodeText();
        check(target.length <= 2048 && /^(https:\/\/[^\s]+|mailto:[^\s?]+@[^\s?]+)$/i.test(target));
        action.delete(PDFName.of('URI'));
        action.delete(PDFName.of('S'));
        action.delete(PDFName.of('Type'));
        link.delete(PDFName.of('A'));
      }
      annotations.remove(i);
      sanitized = true;
    }
  }
  // Walk resolved indirect objects once, including nested direct dictionaries
  // and compressed object streams. Never include annotation or metadata strings.
  function scan(node, depth = 0) {
    check(depth < 48);
    if (node instanceof PDFStream) scan(node.dict, depth + 1);
    if (node instanceof PDFDict) {
      // Ignore inert comments. Reject alternate appearances and interactive annotations.
      if (node.has(PDFName.of('Annots'))) {
        const annotations = node.lookup(PDFName.of('Annots'), PDFArray);
        for (let index = 0; index < annotations.size(); index++) {
          const annotation = annotations.lookup(index, PDFDict);
          check(
            annotation.lookup(PDFName.of('Subtype'), PDFName).decodeText() === 'Text' &&
              !annotation.has(PDFName.of('AP')),
          );
        }
      }
      for (const [name, value] of node.entries()) {
        check(
          !/^(?:AA|OpenAction|JS|JavaScript|EmbeddedFiles|EF|XFA|AcroForm|RichMediaContent|OCProperties|ActualText|AF|Launch|SubmitForm|ImportData|URI|GoToR|NextPage|PresSteps|Collection|Sound|Movie|Rendition|3DD|ExternalData|Encrypt)$/.test(
            name.decodeText(),
          ),
        );
        if (name.decodeText() === 'A') {
          const action = doc.context.lookup(value);
          check(action instanceof PDFDict && !action.has(PDFName.of('S')));
        }
        scan(value, depth + 1);
      }
    } else if (node instanceof PDFArray) node.asArray().forEach((v) => scan(v, depth + 1));
    else if (node instanceof PDFName)
      check(
        !/^(?:Action|JavaScript|Launch|FileAttachment|Filespec|EmbeddedFile|RichMedia|Sound|Movie|Screen|Widget|GoToR|SubmitForm|ImportData|Rendition|Type3)$/.test(
          node.decodeText(),
        ),
      );
  }
  for (const [, object] of doc.context.enumerateIndirectObjects()) scan(object);

  if (sanitized) {
    bytes = await doc.save({ useObjectStreams: false, updateFieldAppearances: false });
    check(bytes.length <= 8000000);
  }
  const boxes = doc.getPages().map((page) => page.getCropBox());
  return { bytes: sanitized ? bytes.buffer : null, boxes };
}

// Only pinned code is evaluated. The document crosses the WASM boundary as
// an ArrayBuffer. No host functions, imports, timers or credentials are exposed.
async function structure(library, input) {
  const require = createRequire(import.meta.url);
  const { newQuickJSWASMModuleFromVariant } = require('quickjs-emscripten-core');
  const quickJs = await newQuickJSWASMModuleFromVariant(
    require('@jitl/quickjs-singlefile-cjs-release-sync').default,
  );
  // Growing WASM memory with outstanding QuickJS handles can invalidate
  // typed views during teardown. Reserve the bounded guest heap up front.
  const capacity = quickJs.module._malloc(88 * 1024 * 1024);
  if (!capacity) throw Error();
  quickJs.module._free(capacity);
  const vm = quickJs.newContext();
  vm.runtime.setMemoryLimit(80 * 1024 * 1024);
  vm.runtime.setMaxStackSize(1024 * 1024);
  const end = Date.now() + 4500;
  vm.runtime.setInterruptHandler(() => Date.now() > end);
  const evaluate = (src) => vm.unwrapResult(vm.evalCode(src));
  evaluate('globalThis.setTimeout = f => f();globalThis.clearTimeout = () => {};').dispose();
  evaluate(readFileSync(library, 'utf8')).dispose();
  failureCode = 13;
  const bytes = vm.newArrayBuffer(input);
  vm.setProp(vm.global, 'documentBytes', bytes);
  bytes.dispose();
  const pending = evaluate('(' + inspectStructure.toString() + ')(new Uint8Array(documentBytes))');
  vm.unwrapResult(vm.runtime.executePendingJobs());
  const result = vm.getPromiseState(pending);
  if (result.type !== 'fulfilled') throw Error();
  const array = vm.getProp(result.value, 'bytes');
  let buffer = input;
  if (!vm.eq(array, vm.null)) {
    const view = vm.getArrayBuffer(array);
    if (view.value.length > 8000000) throw Error();
    buffer = Buffer.from(view.value);
    view.dispose();
  }
  const boxes = vm.getProp(result.value, 'boxes');
  const geometry = vm.dump(boxes);
  boxes.dispose();
  array.dispose();
  result.value.dispose();
  pending.dispose();
  vm.dispose();
  return { buffer, geometry };
}

async function visibleText(bytes, wasmBinary, boxes) {
  const check = (ok) => {
    if (!ok) throw Error();
  };
  check(
    typeof fetch === 'undefined' &&
      typeof process === 'undefined' &&
      typeof require === 'undefined' &&
      typeof WebSocket === 'undefined' &&
      typeof XMLHttpRequest === 'undefined',
  );
  const f = await globalThis.startPdfium({ wasmBinary });
  f.PDFiumExt_Init();
  const mem = f.pdfium;
  const ptr = mem._malloc(bytes.length);
  mem.HEAPU8.set(bytes, ptr);
  const pdf = f.FPDF_LoadMemDocument(ptr, bytes.length, '');
  check(
    pdf &&
      boxes.length > 0 &&
      boxes.length <= 10 &&
      f.FPDF_GetPageCount(pdf) === boxes.length &&
      !f.FPDFDoc_GetJavaScriptActionCount(pdf) &&
      !f.FPDFDoc_GetAttachmentCount(pdf),
  );
  const addr = mem._malloc(32);
  let result = '';
  for (let pageNo = 0; pageNo < boxes.length; pageNo++) {
    const page = f.FPDF_LoadPage(pdf, pageNo);
    const box = boxes[pageNo];
    check(box.x === 0 && box.y === 0);
    check(page && f.FPDFPage_GetRotation(page) === 0);
    const w = f.FPDF_GetPageWidth(page),
      h = f.FPDF_GetPageHeight(page);
    check(w >= 100 && w <= 1200 && h >= 100 && h <= 1500);
    const width = Math.ceil(w * 2),
      height = Math.ceil(h * 2);
    const objects = new Set();
    const total = f.FPDFPage_CountObjects(page);
    check(total > 0 && total <= 10000);
    for (let i = 0; i < total; i++) {
      const obj = f.FPDFPage_GetObject(page, i);
      const type = f.FPDFPageObj_GetType(obj);
      check(type > 0 && type <= 3);
      if (type !== 1) continue;
      const clip = f.FPDFPageObj_GetClipPath(obj);
      check(!clip || f.FPDFClipPath_CountPaths(clip) <= 0);
      check(f.FPDFTextObj_GetTextRenderMode(obj) === 0 && !f.FPDFPageObj_HasTransparency(obj));
      check(f.FPDFPageObj_GetFillColor(obj, addr, addr + 4, addr + 8, addr + 12));
      const [r, g, b, a] = mem.HEAPU32.subarray(addr / 4, addr / 4 + 4);
      check(a === 255 && r * 0.21 + g * 0.72 + b * 0.07 < 185);
      objects.add(obj);
    }
    const layer = f.FPDFText_LoadPage(page);
    check(layer);
    const count = f.FPDFText_CountChars(layer);
    check(count > 0 && result.length + count <= 30000);
    // Compare the final page against the same page with text disabled.
    // A covered glyph or matching background cannot contribute readable ink.
    function render() {
      const bmp = f.FPDFBitmap_Create(width, height, 0);
      check(bmp);
      f.FPDFBitmap_FillRect(bmp, 0, 0, width, height, 0xffffffff);
      f.FPDF_RenderPageBitmap(bmp, page, 0, 0, width, height, 0, 0);
      const base = f.FPDFBitmap_GetBuffer(bmp);
      const pixels = mem.HEAPU8.slice(base, base + width * height * 4);
      f.FPDFBitmap_Destroy(bmp);
      return pixels;
    }
    const shown = render();
    for (const obj of objects) check(f.FPDFPageObj_SetIsActive(obj, false));
    const background = render();
    for (const obj of objects) check(f.FPDFPageObj_SetIsActive(obj, true));
    for (let i = 0; i < count; i++) {
      const ch = String.fromCodePoint(f.FPDFText_GetUnicode(layer, i));
      if (!/[ \r\n\t]/.test(ch)) {
        check(
          objects.has(f.FPDFText_GetTextObject(layer, i)) && f.FPDFText_GetFontSize(layer, i) >= 7,
        );
        check(f.FPDFText_GetCharBox(layer, i, addr, addr + 8, addr + 16, addr + 24));
        const [l, r, b, t] = mem.HEAPF64.subarray(addr / 8, addr / 8 + 4);
        check(l >= 0 && r <= w && b >= 0 && t <= h && r - l >= 0.4 && t - b >= 0.4);
        if (/\p{L}/u.test(ch)) check(t - b >= 2.3);
        let ink = 0;
        for (
          let y = Math.floor(height - (t * height) / h);
          y < Math.ceil(height - (b * height) / h);
          y++
        ) {
          for (let x = Math.floor((l * width) / w); x < Math.ceil((r * width) / w); x++) {
            const k = (y * width + x) * 4;
            if (background[k + 1] - shown[k + 1] > 55) ink++;
          }
        }
        check(ink >= Math.max(1, (r - l) * (t - b) * 0.09));
      }
      result += ch;
    }
    result += '\n';
    f.FPDFText_ClosePage(layer);
    f.FPDF_ClosePage(page);
  }
  return result.trim();
}

// Stable stage codes only. Never forward exceptions or document text on failure.
let failureCode = 10;
try {
  const [, , library, renderer, binary, mode] = process.argv;
  if (mode !== 'wasm') await checkIsolation();
  failureCode = 11;
  const input = readFileSync(0);
  failureCode = 12;
  const { buffer, geometry } = await structure(library, input);
  failureCode = 14;
  // The browser PDFium build uses a memory-only virtual filesystem. Reject a
  // replacement module with new network imports before rendering.
  const wasm = readFileSync(binary);
  const imports = WebAssembly.Module.imports(new WebAssembly.Module(wasm));
  // Host calls are restricted to the pinned Emscripten browser glue and its
  // in-memory filesystem. Fail closed if a dependency changes this interface.
  const allowed = new Set([
    '_tzset_js',
    '_abort_js',
    'fd_close',
    '_emscripten_memcpy_js',
    'emscripten_date_now',
    '__syscall_openat',
    '__syscall_fcntl64',
    '__syscall_ioctl',
    'fd_write',
    'fd_read',
    '__syscall_fstat64',
    '__syscall_stat64',
    '__syscall_newfstatat',
    '__syscall_lstat64',
    'fd_sync',
    'environ_sizes_get',
    'environ_get',
    '__syscall_getdents64',
    '__syscall_unlinkat',
    '__syscall_rmdir',
    'emscripten_resize_heap',
    '_emscripten_throw_longjmp',
    '__assert_fail',
    '__syscall_ftruncate64',
    'fd_seek',
    '_localtime_js',
    '_gmtime_js',
  ]);
  if (
    imports.some(
      (i) =>
        i.kind !== 'function' ||
        !['env', 'wasi_snapshot_preview1'].includes(i.module) ||
        (!allowed.has(i.name) && !/^invoke_[iv]+$/.test(i.name)),
    )
  )
    throw Error();
  failureCode = 15;
  const realm = createContext({}, { codeGeneration: { strings: false, wasm: true } });
  runInContext('globalThis.setTimeout = f => f(); globalThis.clearTimeout = () => {};', realm);
  const glue = readFileSync(renderer, 'utf8')
    .replaceAll('import.meta.url', '""')
    .replace('export { DEFAULT_PDFIUM_WASM_URL, init };', 'globalThis.startPdfium = init;');
  runInContext(glue, realm);
  function copy(buffer) {
    const bytes = runInContext('new Uint8Array(' + buffer.length + ')', realm);
    bytes.set(buffer);
    return bytes;
  }
  const run = runInContext('(' + visibleText.toString() + ')', realm);
  const boxes = runInContext('JSON.parse(' + JSON.stringify(JSON.stringify(geometry)) + ')', realm);
  failureCode = 16;
  const result = await run(copy(buffer), copy(wasm), boxes);
  process.stdout.write(result);
} catch {
  process.exitCode = failureCode;
}
