import type { Tool } from '../../tool-registry.js';
import { linksModel } from '../../../models/links.model.js';
import { categoriesModel } from '../../../models/categories.model.js';
import { resolveActingUser } from '../shared/act-on-behalf.js';
import { normalizeHttpUrl } from '../../../shared/utils/urls.js';
import { LINK_KINDS, normalizeLinkKind } from '../../../entities/link.entity.js';

export const saveLinkTool: Tool = {
  name: 'save_link',
  description:
    'Guarda un link ya clasificado. Cuando el usuario envíe uno o varios links, primero usa analyze_links y ' +
    'llama a esta tool con los datos (título, descripción, summary, keywords) ya confirmados por el usuario. ' +
    'Solo úsala después de: 1) que el usuario confirme una ' +
    'categoría EXISTENTE (o confirme explícitamente crear una nueva con create_category), y 2) tener una breve ' +
    'descripción. La categoría debe existir ya - esta tool NO crea categorías nuevas por su cuenta, para evitar ' +
    'que queden categorías inventadas o mal escritas que el usuario nunca pidió.',
  parameters: {
    type: 'object',
    properties: {
      url: { type: 'string', description: 'La URL a guardar.' },
      category: { type: 'string', description: 'Nombre EXACTO de una categoría que ya existe (ver list_categories).' },
      description: { type: 'string', description: 'Breve descripción de qué es el link.' },
      title: { type: 'string', description: 'Título corto opcional.' },
      summary: { type: 'string', description: 'Resumen del contenido (de analyze_links), para poder buscarlo después.' },
      keywords: { type: 'string', description: 'Palabras clave separadas por coma (de analyze_links).' },
      kind: { type: 'string', enum: [...LINK_KINDS], description: 'Tipo de contenido (de analyze_links): video, article, product u other.' },
      target_user: {
        type: 'string',
        description: 'Solo administrador: nombre o número de otra persona con acceso, para guardárselo a ella en vez de a ti.',
      },
    },
    required: ['url', 'category'],
    additionalProperties: false,
  },

  async execute(args, ctx) {
    const acting = resolveActingUser(ctx, args.target_user ? String(args.target_user) : undefined);
    if ('error' in acting) return acting.error;
    const { userId } = acting;

    const url = normalizeHttpUrl(args.url);
    if (!url) return 'Me falta la URL, o no es un link web válido (debe empezar por http:// o https://).';
    const categoryName = String(args.category ?? '').trim();
    if (!categoryName) return 'Me falta la categoría.';

    const category = categoriesModel.getByName(userId, categoryName);
    if (!category) {
      return (
        `La categoría "${categoryName}" no existe todavía. Usa list_categories para mostrarme las ` +
        'categorías reales y preguntarme en cuál, o create_category si confirmo crear una nueva - no la inventes tú.'
      );
    }
    const id = linksModel.create(userId, {
      url,
      categoryId: category.id,
      title: args.title ? String(args.title) : null,
      description: args.description ? String(args.description) : null,
      summary: args.summary ? String(args.summary).slice(0, 1000) : null,
      keywords: args.keywords ? String(args.keywords).slice(0, 300) : null,
      kind: normalizeLinkKind(args.kind),
    });
    return `Listo, guardé el link (⟦${id}⟧) en la categoría "${category.name}" 🔗`;
  },
};
