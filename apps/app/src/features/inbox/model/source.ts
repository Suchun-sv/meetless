import type { Translator } from '@meetless/i18n';

const RAW = new Set(['paste', 'file', 'camera', 'album', 'drop', 'share', 'project', 'agent']);

/**
 * A material's source line as words. The server sends display text (「邮件」「12 条消息」「PDF 6 页」),
 * but it may send how a material came in (InboxSource: `paste`, `file`, `camera`, `album`, `drop`,
 * `share`, `project`, `agent`): those become 粘贴 / 文件 / 拍照 / 相册 / 拖进来 / 分享 / 项目导入 / 项目 Agent.
 */
export function sourceLabel(t: Translator['t'], source: string): string {
  return RAW.has(source) ? t(`inb.src.${source as 'paste'}`) : source;
}

/**
 * V4's short source word, always Chinese: 邮件, 文档, PDF, 粘贴, 微信, 截图, 项目导入, 项目 Agent. From
 * how it came in when that says it (project, agent, paste), else from what it is.
 */
export function sourceShort(t: Translator['t'], c: { kind: string; source: string }): string {
  if (c.source === 'project') return t('inb.src.project');
  if (c.source === 'agent' || c.kind === 'proposal') return t('inb.src.agent');
  switch (c.kind) {
    case 'mail':
      return t('v4.src.mail');
    case 'chat':
      return t('v4.src.chat');
    case 'pdf':
      return 'PDF';
    case 'docx':
      return t('v4.src.doc');
    case 'image':
      return t('v4.src.image');
    default:
      return c.source === 'paste' ? t('inb.src.paste') : t('v4.src.doc');
  }
}
