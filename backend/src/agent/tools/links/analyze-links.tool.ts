import type { Tool } from '../../tool-registry.js';
import { categoriesModel } from '../../../models/categories.model.js';
import { resolveActingUser } from '../shared/act-on-behalf.js';
import { normalizeHttpUrl } from '../../../shared/utils/urls.js';
import { usersModel } from '../../../models/users.model.js';
import { can } from '../../../services/permissions/permissions.service.js';
import { LINK_KIND_LABELS } from '../../../entities/link.entity.js';
import { analyzeLink, isVideoLink, summarizeLink } from '../../../services/links/link-analyzer.service.js';

export const analyzeLinksTool: Tool = {
  name: 'analyze_links',
  description:
    'Analiza uno o varios links que el usuario envía (reels, videos, artículos) y propone categoría existente, título, ' +
    'descripción y resumen. Úsala SIEMPRE que el usuario envíe links para guardar, antes de save_link. No guarda nada.',
  parameters: {
    type: 'object',
    properties: {
      urls: { type: 'array', items: { type: 'string' }, maxItems: 8, description: 'Links a analizar (máx 8).' },
      target_user: {
        type: 'string',
        description: 'Solo administrador: nombre o número de otra persona con acceso, para analizarlos a su nombre.',
      },
    },
    required: ['urls'],
    additionalProperties: false,
  },

  async execute(args, ctx) {
    const acting = resolveActingUser(ctx, args.target_user ? String(args.target_user) : undefined);
    if ('error' in acting) return acting.error;
    const { userId } = acting;

    const urls = (Array.isArray(args.urls) ? args.urls : [])
      .map((u) => normalizeHttpUrl(u))
      .filter((u): u is string => Boolean(u))
      .slice(0, 8);
    if (urls.length === 0) return 'Me faltan links web válidos (deben empezar por http:// o https://).';

    const categories = categoriesModel.listAll(userId).map((c) => c.name);
    const deepAllowed = can(usersModel.getById(userId), 'links.video_ai');
    const blocks: string[] = [];
    for (let i = 0; i < urls.length; i++) {
      const url = urls[i];
      try {
        const isVideo = isVideoLink(url);
        const analysis = await analyzeLink(url, { deepVideo: deepAllowed && isVideo });
        const videoNote = analysis.deepVideo
          ? '\n   Analicé el video: audio y fotogramas.'
          : isVideo && !deepAllowed
            ? '\n   Para ver y escuchar el video (no solo la página) hace falta el extra *Análisis de video*; avísale al administrador.'
            : '';
        const s = await summarizeLink(url, analysis, categories);
        blocks.push(
          `${i + 1}. ${s.title || '(sin título)'}\n   URL: ${url}\n   Categoría sugerida: ${s.suggestedCategory ?? 'ninguna encaja'}\n` +
            `   Tipo: ${s.kind ? LINK_KIND_LABELS[s.kind] : 'sin definir'}\n` +
            `   Descripción: ${s.description || '-'}\n   Resumen: ${s.summary.slice(0, 300) || '-'}\n` +
            `   [para save_link] summary: ${s.summary} | keywords: ${s.keywords} | kind: ${s.kind ?? 'other'}\n   (fuente: ${analysis.source})${videoNote}`,
        );
      } catch (err) {
        blocks.push(`${i + 1}. ${url}\n   No pude leer este link (${err instanceof Error ? err.message : 'error'}).`);
      }
    }
    return (
      `Categorías existentes: ${categories.join(', ') || '(ninguna)'}\n\n${blocks.join('\n\n')}\n\n` +
      'Muéstrale esto al usuario y pide confirmación con reacciones 👍/👎 (nunca encuestas) antes de llamar save_link; ' +
      'si quiere otra categoría, usa la que diga (debe existir). Pasa summary, keywords y kind a save_link. ' +
      'Pregunta además si quiere guardar esta información en otro lado (nota o lista) y, si no, solo en Links.'
    );
  },
};
