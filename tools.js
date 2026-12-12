/**
 * The model-facing tool set, thin declarations over the service and weather
 * modules. Adding happens from a WeChat photo message: the agent passes the
 * image attachment id (`sha256:…`) it sees in the message, and the service
 * copies the bytes into the wardrobe store.
 */

import { fetchForecast, formatForecast } from './weather.js';

const text = (value) => [{ type: 'text', text: value }];
const STRING_OUTPUT = { schema: { type: 'string' }, render: (_args, value) => text(value) };

/** The session identity a call belongs to; drives auto-photo selection. */
function sessionOf(exec) {
  return exec?.agent?.sessionId ?? null;
}

const MEMBER_PARAM = (service) => ({
  type: 'string',
  required: true,
  description: `归属人：${service.members.join(' / ')}`,
});
const TYPE_PARAM = {
  type: 'string',
  required: true,
  description: '衣物类型，常用值：上衣 / 裤 / 裙 / 外套 / 鞋 / 配饰 / 内衣 / 家居服',
};
const SEASON_PARAM = {
  type: 'string',
  description: '季节：春 / 夏 / 秋 / 冬 / 四季',
};

/** One-line summary used by list and mutations. */
function line(item) {
  const parts = [
    item.member,
    item.type,
    item.color || null,
    item.season || null,
    item.name || null,
  ].filter(Boolean);
  return `${item.id}  ${parts.join(' · ')}${item.photo ? '' : '（无照片）'}`;
}

/**
 * Build the tool definitions bound to one service instance.
 * @param service - the shared wardrobe service.
 * @param defineTool - the registry's tool factory.
 * @param latestPhoto - `(sessionId) => attachmentId | null`, the newest image
 *   seen in that session's inbox; lets the tools default to the photo the
 *   user just sent instead of a hand-copied id.
 */
export function wardrobeTools(service, defineTool, latestPhoto) {
  return [
    defineTool({
      name: 'wardrobe_add',
      description:
        '录入一件家庭衣物到衣柜。photo 省略时自动使用用户本轮刚发的最新图片（推荐，杜绝拿错历史附件）；' +
        '仅在需要指定别的图片时才显式传 sha256:… 或路径。归属人优先用用户原话，识图判断只做兜底。' +
        '成功后提示用户可在 Web 面板「衣柜」查看。',
      parameters: {
        member: MEMBER_PARAM(service),
        type: TYPE_PARAM,
        color: { type: 'string', description: '颜色，如 红色 / 藏青 / 米白' },
        season: SEASON_PARAM,
        name: { type: 'string', description: '短名称，如 红色卫衣 / 羽绒服' },
        note: { type: 'string', description: '备注（品牌、厚度等，可省）' },
        photo: {
          type: 'string',
          description:
            '可选。省略 = 自动用本轮消息刚发的最新图片（推荐）；显式传图片附件 id（sha256:…）或图片文件绝对路径——' +
            '传 id 时必须逐字符复制本轮消息里的 id，绝不可复用历史消息中的附件',
        },
      },
      output: STRING_OUTPUT,
      async execute(args, exec) {
        const sessionId = sessionOf(exec);
        let photo = typeof args.photo === 'string' ? args.photo.trim() : '';
        let auto = false;
        if (!photo && latestPhoto) {
          const latest = latestPhoto(sessionId);
          if (latest) {
            photo = latest;
            auto = true;
          }
        }
        const item = await service.add({ ...args, photo: photo || undefined });
        const lines = [`已录入：${line(item)}`];
        if (auto) lines.push(`照片：自动取自用户刚发的图片（${photo.slice(0, 22)}…）`);
        else if (photo) lines.push(`照片：${photo.startsWith('sha256:') ? `${photo.slice(0, 22)}…` : photo}`);
        else lines.push('本轮没有收到图片，未配图；可让用户补发照片后用 wardrobe_update 换图。');
        const dup = item.photoSha256 ? service.findDuplicatePhoto(item.photoSha256, item.id) : null;
        if (dup) {
          lines.push(`⚠ 这张照片与已有衣物「${dup.name || dup.id}」的照片内容相同——很可能拿错了附件，请核对，必要时用 wardrobe_update 换图。`);
        }
        lines.push('可在 Web 面板「衣柜」查看。');
        return lines.join('\n');
      },
    }),

    defineTool({
      name: 'wardrobe_list',
      description:
        '查询家庭衣物清单，可按 归属人 / 类型 / 季节 组合过滤，或用关键词搜颜色、名称、备注。' +
        '季节过滤同时命中标注「四季」的衣物。结果新录入的在前。',
      parameters: {
        member: { type: 'string', description: `只看这个人：${service.members.join(' / ')}` },
        type: { type: 'string', description: '只看这个类型（需与录入时的值一致，如 外套）' },
        season: { type: 'string', description: '只看这个季节（含四季款）' },
        query: { type: 'string', description: '关键词，匹配名称/颜色/类型/备注' },
      },
      output: STRING_OUTPUT,
      async execute(args) {
        const hits = service.list(args);
        const stats = service.stats();
        const scope = [args.member, args.type, args.season, args.query].filter(Boolean).join(' / ');
        const head = scope ? `命中 ${hits.length} 件（家庭共 ${stats.total} 件；过滤：${scope}）：` : `共 ${stats.total} 件（${Object.entries(stats.byMember).map(([m, n]) => `${m} ${n}`).join('，') || '空'}）：`;
        if (hits.length === 0) return `${head}\n（无记录）`;
        const shown = hits.slice(0, 60);
        const rest = hits.length > shown.length ? `\n…另有 ${hits.length - shown.length} 件未列出，可加过滤条件缩小范围` : '';
        return `${head}\n${shown.map(line).join('\n')}${rest}`;
      },
    }),

    defineTool({
      name: 'wardrobe_update',
      description: '修改一件衣物的字段（颜色、季节、归属人改判等），传 id 和要改的字段。',
      parameters: {
        id: { type: 'string', required: true, description: '衣物 id（wardrobe_list 里取）' },
        member: { type: 'string', description: '归属人（改正判错）' },
        type: { type: 'string', description: '类型' },
        color: { type: 'string', description: '颜色' },
        season: SEASON_PARAM,
        name: { type: 'string', description: '短名称' },
        note: { type: 'string', description: '备注' },
        photo: {
          type: 'string',
          description:
            '更换/补传照片：图片附件 id（sha256:…）必须逐字符取自本轮消息（勿用历史附件），或图片文件绝对路径；省略则不改照片',
        },
      },
      output: STRING_OUTPUT,
      async execute(args) {
        const { id, ...patch } = args;
        const item = await service.update(id, patch);
        if (!item) return `没有找到 ${id}，用 wardrobe_list 确认 id。`;
        const lines = [`已更新：${line(item)}`];
        if (patch.photo && item.photoSha256) {
          const dup = service.findDuplicatePhoto(item.photoSha256, item.id);
          if (dup) lines.push(`⚠ 这张照片与已有衣物「${dup.name || dup.id}」的照片内容相同——很可能拿错了附件，请核对。`);
        }
        return lines.join('\n');
      },
    }),

    defineTool({
      name: 'wardrobe_delete',
      description: '从衣柜删除一件衣物（含照片文件），传 id。',
      parameters: {
        id: { type: 'string', required: true, description: '衣物 id（wardrobe_list 里取）' },
      },
      output: STRING_OUTPUT,
      async execute(args) {
        const item = service.list().find((entry) => entry.id === args.id);
        const removed = await service.remove(args.id);
        if (!removed) return `没有找到 ${args.id}，用 wardrobe_list 确认 id。`;
        return `已删除：${line(item)}`;
      },
    }),

    defineTool({
      name: 'wardrobe_weather',
      description:
        '取上海未来几天的天气预报（Open-Meteo）。生成穿搭推荐时先调这个，再配合 wardrobe_list 按人给搭配。',
      parameters: {
        days: { type: 'integer', description: '天数 1-7，默认 7' },
      },
      output: STRING_OUTPUT,
      async execute(args) {
        const forecast = await fetchForecast(args.days);
        return formatForecast(forecast);
      },
    }),
  ];
}
