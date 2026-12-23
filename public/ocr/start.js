// Loaded only for image-only PDFs. All model and worker requests stay on this origin.
import { GlobalWorkerOptions, getDocument } from './pdf.js';
import Tesseract from './tesseract.esm.min.js';

const asset = name => new URL(name, import.meta.url).href;
GlobalWorkerOptions.workerSrc = asset('pdf.worker.js');

export async function recognize(file, progress = () => {}, signal, report = {}) {
  const cancelled = new DOMException('Распознавание отменено.', 'AbortError');
  if (signal?.aborted) throw cancelled;
  if (!file?.size || file.size > 15 * 1024 * 1024) {
    throw new Error('Выберите непустой PDF до 15 МБ.');
  }

  let task, ocr, render, timeout, rejectStop, stopped = false;
  const barrier = new Promise((_, reject) => { rejectStop = reject; });
  const stop = () => rejectStop(cancelled);
  signal?.addEventListener('abort', stop, { once: true });
  const wait = operation => Promise.race([operation, barrier]);
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d', { alpha: false });
  let index = 0, total = 0;
  try {
    timeout = setTimeout(() => rejectStop(new Error('timeout')), 180000);
    progress('Подготавливаем страницы PDF…');
    const data = await wait(file.arrayBuffer());
    task = getDocument({
      data, wasmUrl: asset('wasm/'), isEvalSupported: false, enableXfa: false,
      maxImageSize: 36000000, canvasMaxAreaInBytes: 96 * 1024 * 1024,
      useWorkerFetch: true, useSystemFonts: true, verbosity: 0,
    });
    const pdf = await wait(task.promise);
    total = Math.min(5, pdf.numPages);
    report.omitted = pdf.numPages > total;
    progress('Загружаем локальные словари…');
    const loading = Tesseract.createWorker('rus+eng', Tesseract.OEM.LSTM_ONLY, {
      langPath: asset('./'), workerPath: asset('worker.min.js'),
      corePath: asset('tesseract-core-simd-lstm.wasm.js'),
      workerBlobURL: false, cacheMethod: 'none', gzip: true,
      logger: event => {
        if (!stopped && event.status === 'recognizing text' && index > 0) {
          progress(`Распознаём страницу ${index} из ${total} · ${Math.round(event.progress * 100)}%`);
        }
      },
      errorHandler: err => rejectStop(new Error(String(err))),
    });
    loading.then(worker => { if (stopped) worker.terminate(); }, () => {});
    ocr = await wait(loading);
    await wait(ocr.setParameters({ tessedit_pageseg_mode: Tesseract.PSM.AUTO, user_defined_dpi: '220' }));
    const pages = [];
    for (index = 1; index <= total; index++) {
      progress(`Распознаём страницу ${index} из ${total}…`);
      let page;
      try {
        page = await wait(pdf.getPage(index));
        const unit = page.getViewport({ scale: 1 });
        const scale = Math.min(2850 / Math.max(unit.width, unit.height),
          Math.sqrt(5800000 / (unit.width * unit.height)));
        if (!(Number.isFinite(scale) && scale > 0)) throw new Error('Invalid page dimensions');
        const viewport = page.getViewport({ scale });
        canvas.width = Math.ceil(viewport.width);
        canvas.height = Math.ceil(viewport.height);
        render = page.render({ canvasContext: ctx, viewport, background: '#ffffff' });
        await wait(render.promise);
        render = null;
        const { data: result } = await wait(ocr.recognize(canvas));
        pages.push(result.text.trim());
      } catch (e) {
        if (signal?.aborted || e === cancelled || e?.message === 'timeout') throw e;
        pages.push('');
      } finally {
        render?.cancel();
        render = null;
        page?.cleanup();
      }
    }
    const text = pages.join('\f');
    if (!text.trim()) throw new Error('empty');
    report.clipped = text.length > 300000;
    return text.slice(0, 300000);
  } catch (err) {
    if (signal?.aborted || err === cancelled) throw cancelled;
    if (err?.name === 'PasswordException') throw new Error('Загрузите PDF без пароля.');
    if (err?.message === 'empty') throw new Error('Не удалось распознать текст. Проверьте качество скана или вставьте текст вручную.');
    if (err?.message === 'timeout') throw new Error('Распознавание заняло больше трёх минут. Выберите фрагмент поменьше.');
    console.warn('Ошибка распознавания PDF', err);
    throw new Error('Не удалось распознать скан. Попробуйте открыть его в актуальной версии Chrome или вставьте текст вручную.');
  } finally {
    stopped = true;
    clearTimeout(timeout);
    signal?.removeEventListener('abort', stop);
    render?.cancel();
    ocr?.terminate().catch(() => {});
    task?.destroy().catch(() => {});
    canvas.width = canvas.height = 1;
  }
}
