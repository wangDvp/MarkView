/* Convert already sanitized preview DOM to a PDF document definition. */
const PAGE_SIZE = { width: 595.28, height: 841.89 };
const MARGIN = 48;
const TABLE_FONT_SIZE = 9;
const TABLE_BORDER = 0.5;
export const CONTENT_WIDTH = PAGE_SIZE.width - MARGIN * 2;

export function definition(root, { name, baseUrl, images = new Map() }) {
  function inline(node, style, inCell) {
    if (node.nodeType === 3) {
      if (inCell) return [{ text: node.textContent, ...style }];
      return node.textContent.split(/(\S{24,})/u).filter(Boolean).map((text) => ({
        text, ...style, ...(/^\S{24,}$/u.test(text) ? { wordBreak: 'break-all' } : {}),
      }));
    }
    if (node.nodeType !== 1) return [];
    const tag = node.tagName;
    if (node.matches('.mdp-code-head, .mdp-task-box')) return [];
    if (tag === 'BR') return [{ text: '\n', ...style }];
    if (tag === 'INPUT') return [{ text: node.checked ? '[x] ' : '[ ] ', ...style }];
    if (tag === 'IMG') return [{ imageNode: images.get(node) || { text: `[图片：${node.alt || '无法读取'}]`, color: '#59636e' } }];
    const next = { ...style };
    if (['B', 'STRONG'].includes(tag)) next.bold = true;
    if (['I', 'EM'].includes(tag)) next.italics = true;
    if (['S', 'DEL'].includes(tag)) next.decoration = 'lineThrough';
    if (tag === 'CODE') { next.background = '#f0f2f4'; next.fontSize = 9; }
    if (tag === 'A') {
      try {
        const url = new URL(node.getAttribute('href'), baseUrl || document.baseURI);
        if (['http:', 'https:', 'mailto:'].includes(url.protocol)) {
          next.link = url.href;
          next.color = '#0969da';
          next.decoration = 'underline';
        }
      } catch { /* Retain the text of unsupported links. */ }
    }
    return [...node.childNodes].flatMap((child) => inline(child, next, inCell));
  }

  function paragraph(node, style = {}, columnWidth) {
    const output = [];
    let runs = [];
    const flush = () => {
      if (!runs.length) return;
      output.push({ text: runs, margin: [0, 0, 0, 8], ...style });
      runs = [];
    };
    for (const run of inline(node, {}, columnWidth !== undefined)) {
      if (run.imageNode) {
        flush();
        const image = run.imageNode;
        output.push(columnWidth !== undefined && image.image ? { ...image, maxWidth: columnWidth } : image);
      } else runs.push(run);
    }
    flush();
    return output;
  }

  function blocks(parent, columnWidth) {
    const output = [];
    let pending = [];
    const flush = () => {
      if (pending.some((node) => node.nodeType !== 3 || node.textContent.trim())) {
        output.push(...paragraph({ nodeType: 1, childNodes: pending, tagName: 'P', matches: () => false }, {}, columnWidth));
      }
      pending = [];
    };
    for (const node of parent.childNodes) {
      if (node.nodeType !== 1 || !/^(H[1-6]|P|DIV|SECTION|ARTICLE|DETAILS|UL|OL|TABLE|PRE|BLOCKQUOTE|HR)$/.test(node.tagName)) {
        pending.push(node);
        continue;
      }
      flush();
      const tag = node.tagName;
      if (/^H[1-6]$/.test(tag)) {
        output.push(...paragraph(node, {
          fontSize: [23, 18, 15, 13, 12, 11][Number(tag[1]) - 1], bold: true,
          margin: [0, 12, 0, 8], headlineLevel: Number(tag[1]),
        }, columnWidth));
      } else if (tag === 'UL' || tag === 'OL') {
        const items = [...node.children].filter((item) => item.tagName === 'LI').map((item) => ({ stack: blocks(item, columnWidth) }));
        if (items.length) output.push({
          [tag === 'UL' ? 'ul' : 'ol']: items, margin: [0, 0, 0, 8],
          start: Math.max(1, Number.parseInt(node.getAttribute('start'), 10) || 1),
        });
      } else if (tag === 'TABLE') {
        const rows = [...node.rows];
        if (!rows.length) continue;
        const columns = rows.reduce((count, row) => Math.max(count, row.cells.length), 1);
        const availableWidth = columnWidth ?? CONTENT_WIDTH;
        const widthBeforePadding = (availableWidth - (columns + 1) * TABLE_BORDER) / columns;
        const padding = Math.min(4, Math.max(0, (widthBeforePadding - TABLE_FONT_SIZE) / 2));
        const cellWidth = Math.max(1, widthBeforePadding - padding * 2);
        const body = rows.map((row) => {
          const cells = [...row.cells].map((cell) => ({
            stack: blocks(cell, cellWidth), bold: cell.tagName === 'TH',
            fillColor: cell.tagName === 'TH' ? '#f6f8fa' : null,
            alignment: ['left', 'center', 'right'].includes(cell.getAttribute('align')) ? cell.getAttribute('align') : 'left',
            margin: [0, 3, 0, 0],
          }));
          while (cells.length < columns) cells.push({ text: '' });
          return cells;
        });
        const tallestImage = [...node.querySelectorAll('img')].reduce((height, image) => Math.max(height, images.get(image)?.height ?? 0), 0);
        // Repeated headers are unbreakable in pdfmake. Bound their height by
        // allowing one character per line and leaving room for cell padding and images.
        const headerSpace = PAGE_SIZE.height - MARGIN * 2 - tallestImage - 40;
        const maxHeaderCharacters = Math.floor(headerSpace / (TABLE_FONT_SIZE * 2));
        const repeatHeader = body[0].every((cell) => {
          if (!cell.bold) return false;
          const [line] = cell.stack;
          return !line || (cell.stack.length === 1 && !line.headlineLevel && Array.isArray(line.text) &&
            line.text.reduce((count, run) => count + run.text.length, 0) <= maxHeaderCharacters);
        });
        output.push({
          table: {
            headerRows: repeatHeader ? 1 : 0,
            widths: Array(columns).fill(`${100 / columns}%`),
            body,
          },
          fontSize: TABLE_FONT_SIZE, margin: [0, 0, 0, 12],
          layout: {
            hLineWidth: () => TABLE_BORDER, vLineWidth: () => TABLE_BORDER,
            hLineColor: () => '#d1d9e0', vLineColor: () => '#d1d9e0',
            paddingLeft: () => padding, paddingRight: () => padding,
          },
        });
      } else if (tag === 'PRE') {
        output.push({
          text: node.textContent.replace(/\t/g, '    '), wordBreak: 'break-all',
          fontSize: 9, lineHeight: 1.3, background: '#f6f8fa',
          preserveLeadingSpaces: true, preserveTrailingSpaces: true,
          margin: [8, 5, 8, 12],
        });
      } else if (tag === 'BLOCKQUOTE') {
        const quoteWidth = columnWidth === undefined ? undefined : Math.max(1, columnWidth - 14);
        output.push({ stack: blocks(node, quoteWidth), color: '#59636e', margin: [14, 0, 0, 8] });
      } else if (tag === 'HR') {
        output.push({ canvas: [{ type: 'line', x1: 0, y1: 0, x2: CONTENT_WIDTH, y2: 0, lineWidth: 0.5, lineColor: '#d1d9e0' }], margin: [0, 6, 0, 12] });
      } else if (['DIV', 'SECTION', 'ARTICLE', 'DETAILS'].includes(tag)) {
        if (!node.matches('.mdp-code-head, .mdp-task-box')) output.push(...blocks(node, columnWidth));
      } else output.push(...paragraph(node, {}, columnWidth));
    }
    flush();
    return output;
  }

  return {
    pageSize: { ...PAGE_SIZE }, pageMargins: [MARGIN, MARGIN, MARGIN, MARGIN],
    info: { title: name, creator: 'Markdown 预览' },
    defaultStyle: { font: 'NotoSansSC', fontSize: 11, lineHeight: 1.35, color: '#1f2328' },
    content: blocks(root),
    pageBreakBefore(node, container) {
      return Boolean(node.headlineLevel && !container.getFollowingNodesOnPage().length && container.getNodesOnNextPage().length);
    },
  };
}
