import { PDFDocument, rgb } from 'pdf-lib';
import fontkit from '@pdf-lib/fontkit';
import QRCode from 'qrcode';
import type { CinemaConfig } from './catalog';
import type { Lang } from './i18n';
import type { OrderView } from './types';
import { formatDate, formatTime, formatMoney } from './money';
import { translate } from './i18n';

/** PDF с кириллицей: шрифт Inter (OFL) встраивается в документ. Одна страница — один билет. */
export async function buildTicketsPdf(order: OrderView, cfg: CinemaConfig, lang: Lang, fonts: { regular: ArrayBuffer | Uint8Array; bold: ArrayBuffer | Uint8Array }) {
  const reg = fonts.regular;
  const bold = fonts.bold;
  const doc = await PDFDocument.create();
  doc.registerFontkit(fontkit);
  doc.setTitle(`${cfg.name} — ${order.film.title[lang]}`);
  const fR = await doc.embedFont(reg, { subset: true });
  const fB = await doc.embedFont(bold, { subset: true });
  const tt = (k: string, v?: Record<string, string | number>) => translate(lang, k, v);
  for (const tk of order.tickets) {
    const page = doc.addPage([420, 595]);
    const ink = rgb(0.08, 0.08, 0.09);
    const muted = rgb(0.42, 0.42, 0.4);
    page.drawRectangle({ x: 0, y: 0, width: 420, height: 595, color: rgb(1, 1, 1) });
    page.drawText(cfg.name, { x: 32, y: 548, size: 16, font: fB, color: ink });
    if (order.demo) {
      page.drawRectangle({ x: 300, y: 540, width: 88, height: 22, color: rgb(0.98, 0.9, 0.7) });
      page.drawText('ДЕМО-БИЛЕТ', { x: 309, y: 547, size: 9, font: fB, color: rgb(0.45, 0.3, 0.05) });
    }
    page.drawText(order.film.title[lang], { x: 32, y: 500, size: 24, font: fB, color: ink });
    page.drawText(`${order.film.age} · ${order.film.durationMin} ${tt('min')} · ${order.film.format}`, { x: 32, y: 478, size: 11, font: fR, color: muted });
    const when = `${formatDate(order.session.startsAt, cfg.timeZone, 'ru-RU', { weekday: 'long', day: 'numeric', month: 'long' })}, ${formatTime(order.session.startsAt, cfg.timeZone)}`;
    page.drawText(when, { x: 32, y: 446, size: 14, font: fR, color: ink });
    page.drawText(`${order.hallName} · ${tt('row_seat_long', { row: tk.row, n: tk.number })}`, { x: 32, y: 420, size: 18, font: fB, color: ink });
    const item = order.items.find((i) => i.seatId === tk.seatId);
    if (item) page.drawText(`${item.type === 'recliner' ? tt('type_recliner') : tt('type_standard')} · ${formatMoney(item.price, cfg)}`, { x: 32, y: 398, size: 11, font: fR, color: muted });
    page.drawText(cfg.address, { x: 32, y: 376, size: 10, font: fR, color: muted });
    const png = await QRCode.toDataURL(tk.token, { margin: 1, width: 600, errorCorrectionLevel: 'M' });
    const img = await doc.embedPng(png);
    page.drawImage(img, { x: 110, y: 120, width: 200, height: 200 });
    page.drawText(tk.token, { x: 32, y: 96, size: 8, font: fR, color: muted });
    page.drawText(`${tt('ticket')} ${tk.id} · ${order.id}`, { x: 32, y: 80, size: 8, font: fR, color: muted });
    if (order.demo) page.drawText('Демонстрационный билет. Деньги не списывались. Недействителен для входа в реальный кинотеатр.', { x: 32, y: 56, size: 7.5, font: fR, color: muted });
  }
  return doc.save();
}

