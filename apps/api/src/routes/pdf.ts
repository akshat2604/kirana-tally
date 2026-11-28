import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { AppError, type AppContext } from '../types.js';
import {
  generateA4GstInvoicePdf,
  generateKachaSlipPdf,
  generateThermalReceiptPdf,
} from '../services/pdf.js';

const InvoicePdfParamsSchema = z.object({
  shopId: z.string().min(1),
  invoiceId: z.string().min(1),
});

const InvoicePdfQuerySchema = z.object({
  format: z.enum(['thermal', 'a4']).default('thermal'),
});

const DraftPdfParamsSchema = z.object({
  shopId: z.string().min(1),
  draftId: z.string().min(1),
});

export function registerPdfRoutes(app: FastifyInstance, ctx: AppContext): void {
  // GET /api/shops/:shopId/invoices/:invoiceId/pdf?format=thermal|a4
  app.get(
    '/api/shops/:shopId/invoices/:invoiceId/pdf',
    { preHandler: [ctx.authMiddleware.requireShopRead] },
    async (request, reply) => {
      const { shopId, invoiceId } = InvoicePdfParamsSchema.parse(request.params);
      const queryParsed = InvoicePdfQuerySchema.safeParse(request.query ?? {});
      if (!queryParsed.success) {
        throw new AppError(
          400,
          'VALIDATION_ERROR',
          'Query param "format" must be "thermal" or "a4"',
        );
      }

      const [shop, invoice] = await Promise.all([
        ctx.catalogService.getShop(shopId),
        ctx.billingService.getInvoice(shopId, invoiceId),
      ]);

      if (!invoice) {
        throw new AppError(404, 'INVOICE_NOT_FOUND', `Invoice ${invoiceId} not found`);
      }

      const format = queryParsed.data.format;
      const pdfBuffer =
        format === 'a4'
          ? await generateA4GstInvoicePdf(shop, invoice)
          : await generateThermalReceiptPdf(shop, invoice);

      const safeNo = invoice.invoiceNumber.replace(/[^A-Za-z0-9_-]/g, '-');
      const filename = `${safeNo}-${format}.pdf`;

      return reply
        .code(200)
        .header('Content-Type', 'application/pdf')
        .header('Content-Disposition', `inline; filename="${filename}"`)
        .header('Cache-Control', 'private, max-age=60')
        .send(pdfBuffer);
    },
  );

  // GET /api/shops/:shopId/drafts/:draftId/kacha-pdf
  app.get(
    '/api/shops/:shopId/drafts/:draftId/kacha-pdf',
    { preHandler: [ctx.authMiddleware.requireShopRead] },
    async (request, reply) => {
      const { shopId, draftId } = DraftPdfParamsSchema.parse(request.params);

      const [shop, draft] = await Promise.all([
        ctx.catalogService.getShop(shopId),
        ctx.billingService.getDraft(shopId, draftId),
      ]);

      if (!draft) {
        throw new AppError(404, 'DRAFT_NOT_FOUND', `Draft ${draftId} not found`);
      }

      const pdfBuffer = await generateKachaSlipPdf(shop, draft, draft.kachaBillResult);
      const safeId = draft.id.replace(/[^A-Za-z0-9_-]/g, '-');

      return reply
        .code(200)
        .header('Content-Type', 'application/pdf')
        .header('Content-Disposition', `inline; filename="kacha-${safeId}.pdf"`)
        .header('Cache-Control', 'private, max-age=60')
        .send(pdfBuffer);
    },
  );
}
