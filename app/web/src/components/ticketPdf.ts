import type { CinemaConfig, Lang, OrderView } from '@shared';
import { buildTicketsPdf } from '@shared/pdf';

export async function ticketsPdf(order: OrderView, cfg: CinemaConfig, lang: Lang) {
  const base = import.meta.env.BASE_URL;
  const [regular, bold] = await Promise.all([
    fetch(`${base}fonts/Inter-Regular.otf`).then((r) => r.arrayBuffer()),
    fetch(`${base}fonts/Inter-SemiBold.otf`).then((r) => r.arrayBuffer()),
  ]);
  const bytes = await buildTicketsPdf(order, cfg, lang, { regular, bold });
  const blob = new Blob([bytes as BlobPart], { type: 'application/pdf' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `tickets-${order.id}.pdf`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
