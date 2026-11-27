#!/usr/bin/env node
/**
 * Generate the bundled sample PDFs for the phase-1 review build.
 *
 *   cd app && pnpm samples
 *
 * Output (app/public/samples/):
 *   sample-en.pdf     ~6 pages, English article prose, standard font, selectable
 *   sample-zh.pdf     2-3 pages, Simplified Chinese prose, embedded subset CJK font
 *   sample-long.pdf   40 pages, English prose, outline with chapter/section entries
 *
 * The generator is deterministic: fixed copy, fixed seeds, fixed metadata date.
 * All three documents have a real text layer (no rasterised text).
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import fontkit from '@pdf-lib/fontkit';
import {
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFName,
  PDFNumber,
  PDFString,
  StandardFonts,
  rgb,
} from 'pdf-lib';

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const APP_DIR = resolve(SCRIPT_DIR, '..');
const OUT_DIR = join(APP_DIR, 'public', 'samples');
const BUILD_DATE = new Date('2026-11-27T08:00:00Z');

const PAGE = { width: 595.28, height: 841.89 }; // A4 in PostScript points
const MARGIN = { top: 76, right: 72, bottom: 84, left: 72 };

const INK = rgb(0.11, 0.12, 0.14);
const MUTED = rgb(0.45, 0.47, 0.52);
const HAIRLINE = rgb(0.82, 0.84, 0.87);
const ACCENT = rgb(0.15, 0.34, 0.72);

// ---------------------------------------------------------------------------
// Text layout
// ---------------------------------------------------------------------------

/** Greedy word wrap; the first line may be shortened by `firstLineIndent`. */
function wrapWords(text, font, size, maxWidth, firstLineIndent = 0) {
  const words = String(text).split(/\s+/).filter(Boolean);
  const lines = [];
  let line = '';
  let limit = maxWidth - firstLineIndent;
  for (const word of words) {
    if (line === '') {
      line = word;
      continue;
    }
    const candidate = `${line} ${word}`;
    if (font.widthOfTextAtSize(candidate, size) <= limit) {
      line = candidate;
    } else {
      lines.push(line);
      line = word;
      limit = maxWidth;
    }
  }
  if (line !== '') lines.push(line);
  return lines;
}

// Simplistic line-breaking rules for Chinese: a closing punctuation mark may
// not start a line and an opening one may not end a line. Good enough for a
// sample document; a real typesetter would be much fussier.
const CJK_NO_LINE_START = new Set(Array.from('，。、；：！？）］｝〉》」』】…％‰℃·’”'));
const CJK_NO_LINE_END = new Set(Array.from('（［｛〈《「『【‘“'));

/** Split Chinese text into break units: CJK glyphs, Latin words, single spaces. */
function tokenizeCjk(text) {
  const tokens = [];
  let i = 0;
  while (i < text.length) {
    const ch = text[i];
    if (ch === ' ') {
      tokens.push(' ');
      i += 1;
      while (i < text.length && text[i] === ' ') i += 1;
      continue;
    }
    if (/[A-Za-z0-9]/.test(ch)) {
      let j = i + 1;
      while (j < text.length && /[A-Za-z0-9.+\-%/]/.test(text[j])) j += 1;
      tokens.push(text.slice(i, j));
      i = j;
      continue;
    }
    tokens.push(ch);
    i += 1;
  }
  return tokens;
}

/** Manual CJK wrap (pdf-lib has no line-breaking for CJK). */
function wrapCjk(text, font, size, maxWidth, firstLineIndent = 0) {
  const lines = [];
  let limit = maxWidth - firstLineIndent;
  let line = '';
  let lineWidth = 0;

  const flush = () => {
    const trimmed = line.replace(/\s+$/u, '');
    if (trimmed !== '') lines.push(trimmed);
    line = '';
    lineWidth = 0;
    limit = maxWidth;
  };

  for (const token of tokenizeCjk(text)) {
    if (token === ' ') {
      if (line === '') continue;
      line += token;
      lineWidth += font.widthOfTextAtSize(token, size);
      continue;
    }

    const tokenWidth = font.widthOfTextAtSize(token, size);
    if (line !== '' && lineWidth + tokenWidth > limit) {
      let carry = '';
      const parts = tokenizeCjk(line);
      while (parts.length > 1 && parts[parts.length - 1] === ' ') parts.pop();
      if (parts.length > 1 && CJK_NO_LINE_START.has(token)) {
        carry = parts.pop();
      } else if (parts.length > 1 && CJK_NO_LINE_END.has(Array.from(line).pop() ?? '')) {
        carry = parts.pop();
      }
      line = parts.join('');
      lineWidth = font.widthOfTextAtSize(line, size);
      flush();
      line = carry + token;
      lineWidth = font.widthOfTextAtSize(line, size);
      continue;
    }

    line += token;
    lineWidth += tokenWidth;
  }
  flush();
  return lines;
}

/**
 * Flow text down A4 pages, breaking pages on demand and optionally trimming
 * trailing pages (used to land the long sample on exactly 40 pages).
 */
class FlowWriter {
  constructor(pdfDoc, { width, height, margin }) {
    this.pdfDoc = pdfDoc;
    this.width = width;
    this.height = height;
    this.margin = margin;
    this.page = null;
    this.y = 0;
    this.currentMeta = {};
    this.pages = [];
  }

  get contentWidth() {
    return this.width - this.margin.left - this.margin.right;
  }

  startPage(meta) {
    if (meta !== undefined) this.currentMeta = meta;
    this.page = this.pdfDoc.addPage([this.width, this.height]);
    this.y = this.height - this.margin.top;
    this.pages.push({ page: this.page, meta: this.currentMeta });
    return this.page;
  }

  ensureSpace(height) {
    if (this.page === null) {
      this.startPage();
      return;
    }
    if (this.y - height < this.margin.bottom) this.startPage();
  }

  /** Draw one wrapped text block (paragraph, heading, title...). */
  block(text, options = {}) {
    const {
      font,
      size,
      lineHeight = Math.round(size * 1.55),
      color = INK,
      spaceBefore = 0,
      spaceAfter = 0,
      firstLineIndent = 0,
      align = 'left',
      cjk = false,
      maxWidth,
      keepWithNext = 0,
      split = false,
    } = options;
    const width = maxWidth ?? this.contentWidth;
    const lines = cjk
      ? wrapCjk(text, font, size, width, firstLineIndent)
      : wrapWords(text, font, size, width, firstLineIndent);
    if (lines.length === 0) return;

    if (split) {
      // Body copy may break across pages. Keep at least two lines on the
      // starting page so a paragraph never leaves a single orphan line.
      this.ensureSpace(spaceBefore + Math.min(2, lines.length) * lineHeight);
      this.y -= spaceBefore;
      for (let i = 0; i < lines.length; i += 1) {
        if (this.y - lineHeight < this.margin.bottom) this.startPage();
        this.drawLine(lines[i], { font, size, lineHeight, color, indent: i === 0 ? firstLineIndent : 0, align, width });
        this.y -= lineHeight;
      }
      this.y -= spaceAfter;
      return;
    }

    this.ensureSpace(spaceBefore + lines.length * lineHeight + spaceAfter + keepWithNext);
    this.y -= spaceBefore;
    for (let i = 0; i < lines.length; i += 1) {
      this.drawLine(lines[i], {
        font,
        size,
        lineHeight,
        color,
        indent: i === 0 ? firstLineIndent : 0,
        align,
        width,
      });
      this.y -= lineHeight;
    }
    this.y -= spaceAfter;
  }

  /** Draw one line of text at the current cursor and align it in the column. */
  drawLine(text, { font, size, lineHeight, color, indent = 0, align = 'left', width }) {
    const lineWidth = font.widthOfTextAtSize(text, size);
    let x = this.margin.left + indent;
    if (align === 'center') x = this.margin.left + ((width ?? this.contentWidth) - lineWidth) / 2;
    else if (align === 'right') x = this.margin.left + (width ?? this.contentWidth) - lineWidth;
    const baseline = this.y - size * 0.82;
    this.page.drawText(text, { x, y: baseline, size, font, color });
  }

  rule(options = {}) {
    const {
      color = HAIRLINE,
      thickness = 0.6,
      spaceBefore = 0,
      spaceAfter = 0,
      width = this.contentWidth,
      x = this.margin.left,
    } = options;
    this.ensureSpace(spaceBefore + thickness + spaceAfter);
    this.y -= spaceBefore;
    this.page.drawLine({
      start: { x, y: this.y },
      end: { x: x + width, y: this.y },
      thickness,
      color,
    });
    this.y -= thickness + spaceAfter;
  }

  spacer(height) {
    this.y -= height;
  }

  trimTo(count) {
    while (this.pages.length > count) {
      this.pages.pop();
      this.pdfDoc.removePage(this.pdfDoc.getPageCount() - 1);
    }
    const last = this.pages[this.pages.length - 1] ?? null;
    this.page = last ? last.page : null;
  }

  /** Footer (and optional running header) pass, once every page exists. */
  finish(options = {}) {
    const {
      font,
      numberFont = font,
      size = 8.5,
      color = MUTED,
      footerLeft = '',
      headerFor = null,
      headerRight = '',
      showRule = true,
    } = options;
    const total = this.pages.length;
    const footerY = this.margin.bottom - 42;
    const ruleY = this.margin.bottom - 24;

    this.pages.forEach(({ page, meta }, index) => {
      if (showRule) {
        page.drawLine({
          start: { x: this.margin.left, y: ruleY },
          end: { x: this.width - this.margin.right, y: ruleY },
          thickness: 0.6,
          color: HAIRLINE,
        });
      }
      if (footerLeft) {
        page.drawText(footerLeft, {
          x: this.margin.left,
          y: footerY,
          size,
          font,
          color,
        });
      }
      const pageLabel = `${index + 1} / ${total}`;
      const labelWidth = numberFont.widthOfTextAtSize(pageLabel, size);
      page.drawText(pageLabel, {
        x: this.width - this.margin.right - labelWidth,
        y: footerY,
        size,
        font: numberFont,
        color,
      });
      const headerLeft = headerFor ? headerFor(meta, index) : '';
      if (headerLeft) {
        page.drawText(headerLeft, {
          x: this.margin.left,
          y: this.height - this.margin.top + 18,
          size,
          font,
          color,
        });
      }
      if (headerRight) {
        const width = font.widthOfTextAtSize(headerRight, size);
        page.drawText(headerRight, {
          x: this.width - this.margin.right - width,
          y: this.height - this.margin.top + 18,
          size,
          font,
          color,
        });
      }
    });
  }
}

/** Fail loudly instead of silently drawing bad glyphs with a standard font. */
function assertStandardFontSafe(font, texts, label) {
  const allowed = new Set(font.getCharacterSet());
  const unsupported = new Set();
  for (const text of texts) {
    for (const ch of text) {
      if (ch === '\n') continue;
      const codePoint = ch.codePointAt(0);
      if (!allowed.has(codePoint)) unsupported.add(ch);
    }
  }
  if (unsupported.size > 0) {
    throw new Error(
      `${label}: characters not available in the standard font: ${[...unsupported].join('')}`,
    );
  }
}

// ---------------------------------------------------------------------------
// Outline (pdf-lib has no high-level API, so build the dictionary by hand)
// ---------------------------------------------------------------------------

/**
 * Attach a nested PDF outline to the catalog.
 *
 * `entries` is `[{ title, pageIndex (0-based), children?: [...] }]`.
 * Destinations use `[page /XYZ left top zoom]` so PDF.js resolves them to a page.
 */
function buildOutline(pdfDoc, entries) {
  const { context } = pdfDoc;

  const rootRef = context.nextRef();
  const root = PDFDict.withContext(context);
  root.set(PDFName.of('Type'), PDFName.of('Outlines'));
  context.assign(rootRef, root);

  const makeNodes = (list, parentRef) => {
    const nodes = list.map((entry) => {
      const dict = PDFDict.withContext(context);
      dict.set(PDFName.of('Title'), PDFString.of(entry.title));
      dict.set(PDFName.of('Parent'), parentRef);

      const page = pdfDoc.getPage(entry.pageIndex);
      const { height } = page.getSize();
      const dest = PDFArray.withContext(context);
      dest.push(page.ref);
      dest.push(PDFName.of('XYZ'));
      dest.push(PDFNumber.of(0));
      dest.push(PDFNumber.of(height));
      dest.push(PDFNumber.of(0));
      dict.set(PDFName.of('Dest'), dest);

      const ref = context.nextRef();
      context.assign(ref, dict);
      return { entry, dict, ref };
    });

    for (let i = 0; i < nodes.length; i += 1) {
      if (i > 0) nodes[i].dict.set(PDFName.of('Prev'), nodes[i - 1].ref);
      if (i < nodes.length - 1) nodes[i].dict.set(PDFName.of('Next'), nodes[i + 1].ref);
    }

    let total = nodes.length;
    for (const node of nodes) {
      const children = node.entry.children ?? [];
      if (children.length === 0) continue;
      const childNodes = makeNodes(children, node.ref);
      node.dict.set(PDFName.of('First'), childNodes.nodes[0].ref);
      node.dict.set(PDFName.of('Last'), childNodes.nodes[childNodes.nodes.length - 1].ref);
      node.dict.set(PDFName.of('Count'), PDFNumber.of(childNodes.total));
      total += childNodes.total;
    }
    return { nodes, total };
  };

  const top = makeNodes(entries, rootRef);
  root.set(PDFName.of('First'), top.nodes[0].ref);
  root.set(PDFName.of('Last'), top.nodes[top.nodes.length - 1].ref);
  root.set(PDFName.of('Count'), PDFNumber.of(top.total));
  pdfDoc.catalog.set(PDFName.of('Outlines'), rootRef);
  pdfDoc.catalog.set(PDFName.of('PageMode'), PDFName.of('UseOutlines'));

  return top.total;
}

// ---------------------------------------------------------------------------
// Sample 1: English article (~6 pages)
// ---------------------------------------------------------------------------

const EN_BLOCKS = [
  { kind: 'title', text: 'Reading with AI — a short essay' },
  {
    kind: 'subtitle',
    text: 'On attention, translation, and keeping the page in front of you',
  },
  { kind: 'byline', text: 'XPDF sample document · English' },

  { kind: 'h2', text: 'The window and the room' },
  {
    kind: 'p',
    text: 'For most of my reading life, translation happened in another window. I would highlight a sentence, copy it, switch tabs, paste it, and wait for an answer. The answer arrived stripped of the paragraph it belonged to. I would read it once, then go back to the original and read that once more, trying to hold both versions in my head at the same time. The cost was never only the extra click. It was the small break in attention that came with it, repeated a hundred times a day, until a careful argument started to feel like a list of errands.',
  },
  {
    kind: 'p',
    text: 'The window was a good tool and a poor habit. It assumed that understanding is a transaction: selection goes in, meaning comes out, and the reader is unchanged in between. But reading is not a sequence of independent transactions. A sentence is doing work inside a paragraph; the paragraph is doing work inside an argument; the argument is answering a question that the document posed several pages earlier. When you lift the sentence out, you keep its words and lose its job.',
  },
  {
    kind: 'p',
    text: 'What I want instead is modest. I want the page to stay where it is, and I want help to appear next to the place where I am stuck. I want to see the original and the translation together without arranging two windows. I want to choose the machine and the model and the language, because the terms of the exchange are mine to set. Most of all, I want to keep reading, rather than to keep switching.',
  },
  {
    kind: 'p',
    text: 'This is not an argument against browser tabs. It is an argument about where the help should live. A tab is a place you go; a card is a thing that comes to you. The difference sounds minor until you have done it a few hundred times, at which point it is the difference between reading a document and managing a workflow.',
  },

  { kind: 'h2', text: 'What translation actually costs' },
  {
    kind: 'p',
    text: 'There is a bill for every translation, and only part of it is paid in money. The first line item is attention: the moment it takes to leave the page, find the other window, paste, wait, and return is short, but the return is not free. Readers do not resume exactly where they stopped. They resume a little behind, re-reading the sentence before the one they selected, rebuilding the rhythm they had just found.',
  },
  {
    kind: 'p',
    text: 'The second item is context. A translator working from a single sentence can produce a correct sentence, but correctness is not the same as fidelity. The pronoun that has no antecedent, the technical term whose meaning is fixed three paragraphs earlier, the irony that depends on the section heading — all of these are visible on the page and invisible in a clipboard. Machines are increasingly good at guessing what was lost; none of them can be certain.',
  },
  {
    kind: 'p',
    text: 'The third item is trust. A translation that appears in another window, produced by a service I did not choose, from text I did not mean to upload, asks me to believe several things at once. I am asked to believe that the service is honest about what it does with the text, that the model is the one I think it is, and that the output has not been quietly shaped for someone else’s purpose. Those beliefs are not impossible, but they are expensive, and they are paid every time.',
  },
  {
    kind: 'p',
    text: 'None of these costs appear on an invoice. That is exactly why they are worth naming. A tool that makes the transaction cheap but leaves the reader poorer has not solved the problem; it has moved it. The test of a translation interface is not how fast it produces words, but whether the reader is still reading the same document five minutes later.',
  },

  { kind: 'h2', text: 'The economics of a click' },
  {
    kind: 'p',
    text: 'A click is cheap to build and expensive to repeat. Interface designers measure the cost of an action by how long it takes, which is almost never how it feels. Ten milliseconds of machine time and two seconds of human attention are not the same currency, and no amount of optimization converts one into the other. The relevant number is not the click itself, but the number of times the reader has to decide whether to click.',
  },
  {
    kind: 'p',
    text: 'This is why the location of the help matters more than its speed. A translation that is already in the right place, offered by a toolbar that appears where the eye already is, asks the reader to make one decision instead of three: what to select, where to go, what to paste. Each removed decision is a small refund of attention, and attention is the only budget a reader cannot borrow against.',
  },
  {
    kind: 'p',
    text: 'The same economics govern how the result is dismissed. A card that closes itself when the reader looks away is useful; a card that must be closed by hand is a small chore. A pinned panel that survives scrolling is a place to put a thought; a panel that vanishes on a page change is a thought that has to be recovered. None of these choices look like much in isolation. Together they decide whether the tool is used at all.',
  },

  { kind: 'h2', text: 'Machines and the shape of attention' },
  {
    kind: 'p',
    text: 'The current generation of language models is very good at the part of translation that used to require a dictionary, and noticeably less good at the part that requires a reader. It knows that two words are equivalents in most contexts; it does not know which context you are in. This is not a defect that a larger model will simply erase. It is a consequence of what the model is given. A model sees the text it is sent and nothing else: no paragraph above, no heading below, no knowledge of why you are reading this document today.',
  },
  {
    kind: 'p',
    text: 'That asymmetry is why context matters so much in the interface. If the app knows which paragraph contains your selection, it can send the paragraph without asking you to copy it. If it knows the document title, it can tell the model what kind of text this is. If it respects a custom instruction, it can keep your terminology stable across an afternoon’s reading. None of these are impressive features. Together they are the difference between a plausible translation and a useful one.',
  },
  {
    kind: 'p',
    text: 'There is a temptation to make the machine do more: summarize the page, explain the argument, rewrite the section in simpler language. Some of that will be valuable. But a reader’s attention is the scarce resource, and every added surface competes for it. The most useful AI feature in a reader may turn out to be the one that disappears when it is not needed.',
  },
  {
    kind: 'p',
    text: 'There is also a quieter problem: the better the translation, the easier it is to stop noticing the original. A reader who only sees fluent output begins to trust a voice they did not hear. That is why the original should always be one gesture away, and why the translation should never pretend to be the document.',
  },

  { kind: 'h2', text: 'Context is the argument' },
  {
    kind: 'p',
    text: 'In the design of any translation tool, the interesting question is not which model it uses. It is what the tool is allowed to send. A selection is the unit the reader controls. The surrounding paragraph is the unit the reader did not choose but probably needs. The document title is almost always safe and almost always useful. A line has to be drawn somewhere, and the honest thing is to draw it where the reader can see it and move it.',
  },
  {
    kind: 'p',
    text: 'This is why the choice between paragraph context and selection-only is worth exposing rather than hiding. For a paper about public policy, the paragraph is a gift. For a contract, or a medical record, or a private letter, the paragraph may be exactly what should not leave the machine. A default is an opinion about which case is common. A setting is an acknowledgment that the reader knows better.',
  },
  {
    kind: 'p',
    text: 'The same logic applies to what happens after the translation arrives. A translation that vanishes when the reader clicks elsewhere is not a feature; it is a loss. A translation that can be pinned, kept beside the page while the reader scrolls, compared against the original, is the beginning of a reading practice. The document stays untouched. The translation stays temporary. The reader stays in charge.',
  },
  {
    kind: 'p',
    text: 'The settings that matter most are the ones a reader can explain to someone else. Sending the sentence and the paragraph around it is explainable. Sending contextual signals to improve quality is not. A tool earns trust by being describable in the plainest terms, and by making those terms true.',
  },

  { kind: 'h2', text: 'A privacy ledger' },
  {
    kind: 'p',
    text: 'The privacy question in a reading tool is simpler than it is usually made to sound. Reading should not send anything anywhere. Translation should send exactly what the reader selected, plus whatever context the reader agreed to include, and nothing else. There should be no telemetry, no analytics, no crash reports that happen to contain the page, and no quiet upload of the document to improve the service. These are not sophisticated commitments. They are the minimum.',
  },
  {
    kind: 'p',
    text: 'The harder part is making the commitment visible. A reader should be able to answer, without reading documentation, what left the machine and when. That means the app should show the provider and the model on the translation itself. It means a selection-only mode should be a real mode, not a checkbox that is ignored by the next feature. It means an unconfigured app should say so, rather than quietly using a service the reader never chose.',
  },
  {
    kind: 'p',
    text: 'Privacy, in the end, is a ledger. Each request is a line. The reader should be able to read the ledger, and the app should never add a line the reader did not authorize. That is a low bar, and it is remarkable how often reading software fails to clear it.',
  },
  {
    kind: 'p',
    text: 'This is why the provider and model belong on the card itself, next to the text they produced. Attribution is not vanity; it is the reader’s ability to check the terms of the exchange after the fact. A translation whose origin is hidden is a rumor with good grammar.',
  },

  { kind: 'h2', text: 'A small grammar of trust' },
  {
    kind: 'p',
    text: 'Trust in a tool is built out of small, boring consistencies. The button does what it says. The translation appears where the selection was. Stopping a stream stops the cost. An error explains itself and offers the next step. The document is never modified, and the app says so. None of this is exciting, and all of it is what makes an AI feature feel like part of a reader rather than a demo bolted onto one.',
  },
  {
    kind: 'p',
    text: 'There is also a grammar of restraint. Not every selection needs a translation. Not every page needs a summary. Not every feature needs to be on by default. A reader is a person doing a difficult thing with limited attention, and the software’s job is to protect that attention, not to compete for it. The best reading tools are quiet. They are present when needed and absent when not.',
  },
  {
    kind: 'p',
    text: 'This essay is a sample document, and it is also an argument. The argument is that translation belongs next to the text, that the reader should choose the terms, and that a document should be able to stay closed. If those three things are true, the rest is engineering. If they are not, no amount of model quality will make the experience feel right.',
  },
  {
    kind: 'p',
    text: 'The point is not that AI should be everywhere in a reader. The point is that it should be exactly where the reader needs it, for exactly as long as it is useful, at a cost the reader agreed to. That is a narrower ambition than most product announcements, and a harder one to ship.',
  },

  { kind: 'h2', text: 'Coda: the page stays open' },
  {
    kind: 'p',
    text: 'So the test is simple. Open a document, select a sentence you do not fully understand, and ask. If the answer arrives beside the sentence, if the original is one click away, if stopping costs nothing and leaving changes nothing, then the tool has done its job. The page stays open. The reader stays in it. Everything else is detail.',
  },
  {
    kind: 'note',
    rule: true,
    text: 'About this sample — This essay was written for the XPDF phase-1 review build, so that selection, paragraph context and streaming translation have real prose to work against. It is deliberately plain: no figures, no footnotes, no layout tricks, just sentences in a column, the way most reading still happens. Everything on these pages is real text and can be selected.',
  },
  {
    kind: 'note',
    text: 'If you are reviewing the reader, try selecting a sentence in the middle of a paragraph and translating it, then scroll while the answer streams in. The same action works on the Chinese sample, where the line breaks are decided by the app rather than by a typesetter.',
  },
];

async function buildEnglishSample(outPath) {
  const pdfDoc = await PDFDocument.create();
  pdfDoc.setTitle('Reading with AI — a short essay');
  pdfDoc.setAuthor('XPDF sample document');
  pdfDoc.setSubject('Sample article with selectable text for the XPDF review build');
  pdfDoc.setCreator('xpdf tools/make-samples.mjs');
  pdfDoc.setProducer('pdf-lib');
  pdfDoc.setCreationDate(BUILD_DATE);
  pdfDoc.setModificationDate(BUILD_DATE);

  const body = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const bold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const italic = await pdfDoc.embedFont(StandardFonts.HelveticaOblique);

  assertStandardFontSafe(
    body,
    EN_BLOCKS.map((block) => block.text),
    'sample-en',
  );

  const flow = new FlowWriter(pdfDoc, { ...PAGE, margin: MARGIN });
  flow.startPage({});

  for (const block of EN_BLOCKS) {
    switch (block.kind) {
      case 'title':
        flow.block(block.text, {
          font: bold,
          size: 24,
          lineHeight: 29,
          spaceBefore: 2,
          spaceAfter: 6,
        });
        break;
      case 'subtitle':
        flow.block(block.text, {
          font: italic,
          size: 12.5,
          lineHeight: 18,
          color: MUTED,
          spaceAfter: 14,
        });
        break;
      case 'byline':
        flow.block(block.text, {
          font: body,
          size: 9,
          lineHeight: 13,
          color: MUTED,
          spaceAfter: 12,
        });
        flow.rule({ width: 56, thickness: 2, color: ACCENT, spaceAfter: 20 });
        break;
      case 'h2':
        flow.block(block.text, {
          font: bold,
          size: 15,
          lineHeight: 21,
          spaceBefore: 22,
          spaceAfter: 7,
          keepWithNext: 54,
        });
        break;
      case 'p':
        flow.block(block.text, {
          font: body,
          size: 11.5,
          lineHeight: 18,
          spaceAfter: 10,
          split: true,
        });
        break;
      case 'note':
        if (block.rule) {
          flow.rule({
            width: 56,
            thickness: 0.8,
            color: HAIRLINE,
            spaceBefore: 20,
            spaceAfter: 12,
          });
        }
        flow.block(block.text, {
          font: italic,
          size: 9.5,
          lineHeight: 15,
          color: MUTED,
          spaceAfter: 8,
        });
        break;
      default:
        throw new Error(`sample-en: unknown block kind ${block.kind}`);
    }
  }

  flow.finish({
    font: body,
    size: 8.5,
    footerLeft: 'Reading with AI — a short essay · XPDF sample document',
  });

  const bytes = await pdfDoc.save();
  writeFileSync(outPath, bytes);
  return { pages: pdfDoc.getPageCount(), bytes: bytes.length };
}

// ---------------------------------------------------------------------------
// Sample 2: Simplified Chinese article (2-3 pages)
// ---------------------------------------------------------------------------

const ZH_BLOCKS = [
  { kind: 'title', text: 'AI 时代的阅读方式' },
  { kind: 'subtitle', text: '关于注意力、翻译与把书页留在眼前' },
  { kind: 'byline', text: 'XPDF 示例文档 · 简体中文' },

  { kind: 'h2', text: '从另一个窗口说起' },
  {
    kind: 'p',
    text: '在很长一段时间里，我的翻译都发生在另一个窗口。选中一句话，复制，切换标签页，粘贴，然后等待。答案回来了，却已经离开了它所在的段落。我读一遍译文，再回到原文读一遍，努力把两种说法同时记在脑子里。代价从来不只是多按几次键，而是注意力被反复切断；一天下来，一个本来连贯的论证，读起来像一串彼此无关的杂事。',
  },
  {
    kind: 'p',
    text: '那个窗口是一个好工具，却是一种坏习惯。它假设理解是一笔交易：选中进去，意义出来，读者在中间不发生任何变化。可阅读并不是一连串独立的交易。一句话在段落里承担一种作用，段落在论证里承担另一种作用，而论证又在回答几页之前提出的问题。把句子抽出来，你留住了它的词，却丢掉了它的位置。',
  },
  {
    kind: 'p',
    text: '我真正想要的其实很朴素：书页留在原处，帮助出现在我卡住的地方旁边。我想同时看到原文和译文，而不必在两个窗口之间来回安排；我想自己选择服务商、模型和目标语言，因为这场交换的条件应该由我来定。最重要的是，我想继续读下去，而不是继续切换。',
  },

  { kind: 'h2', text: '翻译真正的成本' },
  {
    kind: 'p',
    text: '每一次翻译都有账单，其中只有一部分用钱支付。第一项是注意力。离开页面、找到另一个窗口、粘贴、等待、再回来，这一过程短则几秒，但回来并不是免费的。读者不会精确地回到刚才停下的地方，而是会往回退一点，重读前一句，重新找回刚刚建立的节奏。',
  },
  {
    kind: 'p',
    text: '第二项是上下文。只根据一句话工作的译者可以给出正确的一句话，但正确不等于忠实。没有先行词可指的代词、三段之前才被定义的术语、依赖小节标题才成立的讽刺语气——这些在页面上看得见，在剪贴板里却消失了。机器越来越擅长猜测丢失了什么，但没有一台机器能对此确信。',
  },
  {
    kind: 'p',
    text: '第三项是信任。当译文出现在另一个窗口，由我并未选择的公司生成，源文本又来自我并不打算上传的文档，我就必须同时相信好几件事：相信这家公司对自己如何处理文本是诚实的，相信模型确实是我以为的那一个，相信输出没有被悄悄塑造成别人想要的样子。这些信任并非不可能，但它们很贵，而且每次都要重新支付。',
  },
  {
    kind: 'p',
    text: '这些成本不会出现在任何一张发票上，正因如此才值得把它说清楚。一个让交易变便宜、却让读者变穷的工具，并没有解决问题，只是把问题挪了个地方。检验翻译界面的标准，不是它多快产出文字，而是五分钟后读者是否还在读同一份文档。',
  },

  { kind: 'h2', text: '机器与注意力的形状' },
  {
    kind: 'p',
    text: '现在这一代语言模型非常擅长翻译中过去需要查词典的部分，却明显不擅长需要读者参与的部分。它知道两个词在大多数语境下是对应的，却不知道你此刻处在哪一种语境。这不是靠更大的模型就能轻易抹掉的缺陷，而是由它接收到什么决定的：模型只看见被发送的文本，看不见上面的段落、下面的标题，也不知道你今天为什么要读这份文件。',
  },
  {
    kind: 'p',
    text: '正因为这种不对称，界面里的上下文才如此重要。如果应用知道你选中的句子属于哪一段，它就可以顺带发送那一段，而不需要你复制；如果它知道文档标题，就能告诉模型这是什么类型的文本；如果它尊重一条自定义指令，就能让你一个下午的阅读保持术语一致。这些都不是什么惊人的功能，合在一起，却决定了译文是“看起来合理”还是“真的有用”。',
  },
  {
    kind: 'p',
    text: '人们很容易想让机器做得更多：总结这一页、解释这个论证、用更简单的语言重写整节。其中有些会有价值，但读者的注意力才是稀缺资源，每多出一个界面，就多一次争夺。在阅读器里最有用的 AI 功能，也许恰恰是在不需要时安静消失的那一个。',
  },
  {
    kind: 'p',
    text: '还有一个更安静的问题：译文越流畅，人就越容易忘记原文。只看见流畅输出的读者，会开始信任一个自己并未听见的声音。这就是为什么原文应该永远只差一个手势，也是为什么译文永远不该假装自己就是文档本身。',
  },

  { kind: 'h2', text: '上下文就是论证' },
  {
    kind: 'p',
    text: '任何翻译工具的设计里，真正有意思的问题不是它用哪个模型，而是它被允许发送什么。选中文本是读者控制的单位；周围的段落是读者没有主动选择、但很可能需要的单位；文档标题几乎总是安全，也几乎总是有用。边界必须画在某处，诚实的做法是把它画在读者看得见、也能移动的地方。',
  },
  {
    kind: 'p',
    text: '这就是为什么“段落上下文”与“仅选中文本”之间的选择值得摆在明面上，而不是藏起来。对一篇公共政策论文来说，段落是一份礼物；对一份合同、一份病历或一封私人信件来说，段落恰恰可能是不该离开这台机器的内容。默认值体现的是对“哪种情况更常见”的判断，而设置项则承认：读者比你更清楚。',
  },
  {
    kind: 'p',
    text: '译文到达之后也一样。点击别处就消失的译文算不上功能，只能算损失；能够固定、能在滚动时留在页面旁边、能与原文对照的译文，才是一种阅读方式的开始。文档始终不被修改，译文始终只是临时的，而控制权始终在读者手里。',
  },

  { kind: 'h2', text: '隐私是一笔账' },
  {
    kind: 'p',
    text: '阅读工具里的隐私问题，其实比通常描述的简单。阅读本身不应该发送任何东西；翻译只应发送读者选中的内容，加上读者同意附带的上下文，此外什么都不发。没有遥测，没有统计分析，没有“顺带上报的崩溃日志”，也没有为了改进服务而悄悄上传整份文档。这些算不上什么高级承诺，只是最低要求。',
  },
  {
    kind: 'p',
    text: '更难的是让这份承诺看得见。读者应该不必读文档就能回答：什么内容、在什么时候离开了这台机器。这意味着应用要在译文上标明服务商和模型，意味着“仅选中文本”必须是真正生效的模式，而不是被下一个功能忽略的勾选项，也意味着一台尚未配置的应用应该直说，而不是悄悄使用读者从未选择过的服务。',
  },
  {
    kind: 'p',
    text: '说到底，隐私是一笔账。每一次请求是一行记录，读者应该能读到这笔账，而应用永远不该擅自增加读者没有授权的一行。这个标准并不高，但令人意外的是，很多阅读软件连它都没有达到。',
  },

  { kind: 'h2', text: '结语：让书页开着' },
  {
    kind: 'p',
    text: '所以检验标准很简单。打开一份文档，选中一句你还没有完全理解的句子，然后发问。如果答案就出现在句子旁边，如果原文只需一次点击就能看到，如果中断不产生费用、离开也不改变任何东西，那么这个工具就完成了它的工作。书页仍然开着，读者仍然在书里。剩下的都是细节。',
  },
];

const FONTS_DIR = process.env.WINDIR
  ? join(process.env.WINDIR, 'Fonts')
  : 'C:\\Windows\\Fonts';

const CJK_FONT_CANDIDATES = [
  { label: 'SimHei', path: join(FONTS_DIR, 'simhei.ttf') },
  { label: 'DengXian', path: join(FONTS_DIR, 'Deng.ttf') },
  { label: 'Noto Sans SC', path: join(FONTS_DIR, 'NotoSansSC-VF.ttf') },
];

const NON_ASCII_PATTERN = /[^\x00-\x7f]/u;

/** Collect every glyph the Chinese sample will draw, so the font can be vetted. */
function collectChineseText() {
  const texts = [];
  for (const block of ZH_BLOCKS) texts.push(block.text);
  texts.push('XPDF 示例文档 · 简体中文');
  return texts;
}

/**
 * Pick the first machine font that covers the whole Chinese sample.
 * Throws with every attempted path and error if none does.
 */
function loadChineseFont(texts) {
  const failures = [];
  for (const candidate of CJK_FONT_CANDIDATES) {
    if (!existsSync(candidate.path)) {
      failures.push(`${candidate.label}: not found at ${candidate.path}`);
      continue;
    }
    try {
      const bytes = readFileSync(candidate.path);
      const inspected = fontkit.create(bytes);
      const missing = new Set();
      for (const text of texts) {
        for (const ch of text) {
          if (ch === '\n' || ch === ' ') continue;
          const glyph = inspected.glyphForCodePoint(ch.codePointAt(0));
          if (!glyph || glyph.id === 0) missing.add(ch);
        }
      }
      if (missing.size > 0) {
        failures.push(
          `${candidate.label}: missing glyph(s) ${[...missing].join('')} in ${candidate.path}`,
        );
        continue;
      }
      return {
        label: candidate.label,
        family: inspected.familyName,
        path: candidate.path,
        bytes,
      };
    } catch (error) {
      failures.push(`${candidate.label}: ${error.message} (${candidate.path})`);
    }
  }
  throw new Error(
    ['No usable CJK font found. Tried:', ...failures.map((line) => `  - ${line}`)].join('\n'),
  );
}

async function buildChineseSample(outPath) {
  const pdfDoc = await PDFDocument.create();
  pdfDoc.setTitle('AI 时代的阅读方式');
  pdfDoc.setAuthor('XPDF 示例文档');
  pdfDoc.setSubject('XPDF 评审版本的简体中文示例文档');
  pdfDoc.setCreator('xpdf tools/make-samples.mjs');
  pdfDoc.setProducer('pdf-lib');
  pdfDoc.setCreationDate(BUILD_DATE);
  pdfDoc.setModificationDate(BUILD_DATE);

  const texts = collectChineseText();
  const fontInfo = loadChineseFont(texts);
  pdfDoc.registerFontkit(fontkit);
  const zh = await pdfDoc.embedFont(fontInfo.bytes, { subset: true });
  const latin = await pdfDoc.embedFont(StandardFonts.Helvetica);

  const flow = new FlowWriter(pdfDoc, { ...PAGE, margin: MARGIN });
  flow.startPage({});

  for (const block of ZH_BLOCKS) {
    switch (block.kind) {
      case 'title':
        flow.block(block.text, {
          font: zh,
          size: 21,
          lineHeight: 28,
          cjk: true,
          spaceBefore: 2,
          spaceAfter: 6,
        });
        break;
      case 'subtitle':
        flow.block(block.text, {
          font: zh,
          size: 11.5,
          lineHeight: 18,
          color: MUTED,
          cjk: true,
          spaceAfter: 12,
        });
        break;
      case 'byline':
        flow.block(block.text, {
          font: zh,
          size: 9,
          lineHeight: 14,
          color: MUTED,
          cjk: true,
          spaceAfter: 10,
        });
        flow.rule({ width: 56, thickness: 2, color: ACCENT, spaceAfter: 14 });
        break;
      case 'h2':
        flow.block(block.text, {
          font: zh,
          size: 14.5,
          lineHeight: 22,
          cjk: true,
          spaceBefore: 16,
          spaceAfter: 6,
          keepWithNext: 65,
        });
        break;
      case 'p':
        flow.block(block.text, {
          font: zh,
          size: 11.5,
          lineHeight: 21.5,
          cjk: true,
          firstLineIndent: 23,
          spaceAfter: 3,
          split: true,
        });
        break;
      default:
        throw new Error(`sample-zh: unknown block kind ${block.kind}`);
    }
  }

  flow.finish({
    font: zh,
    numberFont: latin,
    size: 8.5,
    footerLeft: 'AI 时代的阅读方式 · XPDF 示例文档',
  });

  const bytes = await pdfDoc.save();
  writeFileSync(outPath, bytes);
  return {
    pages: pdfDoc.getPageCount(),
    bytes: bytes.length,
    font: fontInfo.label,
    fontFile: fontInfo.path,
  };
}

// ---------------------------------------------------------------------------
// Sample 3: 40-page English document with an outline
// ---------------------------------------------------------------------------

const LONG_CHAPTERS = [
  {
    title: "The Reader's Problem",
    intro: [
      'Every reading tool begins with a complaint. The complaint is rarely that the text is unavailable; it is that the reader keeps leaving it. A document in a second language asks for two kinds of work at once — decoding the words and following the argument — and most interfaces force those two kinds of work into different windows.',
      'This chapter describes the problem the rest of the document circles around: how to keep a reader in place while giving them exactly the help they asked for, at the moment they asked for it.',
    ],
    sections: [
      { title: 'Attention as a scarce resource', offset: 0 },
      { title: 'The cost of leaving the page', offset: 2 },
      { title: 'What a reading tool owes the reader', offset: 4 },
    ],
  },
  {
    title: 'A Short History of Looking Up',
    intro: [
      "Looking things up used to be a physical act. A dictionary sat within arm's reach, a bookmark marked the page, and a reader could pause for ten seconds without losing the thread. The tools changed faster than the habits did: the dictionary moved into a browser tab, the tab multiplied, and the pause turned into a detour.",
      'Much of what feels new about reading with AI is an old problem with a faster answer. The history is short, but it explains why the current interfaces look the way they do.',
    ],
    sections: [
      { title: 'Dictionaries and desk space', offset: 0 },
      { title: 'From clipping to copying', offset: 2 },
      { title: 'The browser tab as a translation layer', offset: 4 },
    ],
  },
  {
    title: 'What Machines Learned',
    intro: [
      'The machinery behind modern translation was trained on enormous collections of text that people had already translated. It learned associations between phrases, then between sentences, and finally between longer stretches of meaning. The result is genuinely impressive and structurally limited: the model can only work with what it is given, and it has no way of knowing what the reader can see but did not select.',
      'This chapter looks at what the model learns, what it cannot learn, and why the boundary of its input matters more than the size of the model.',
    ],
    sections: [
      { title: 'Patterns in parallel text', offset: 0 },
      { title: 'The limits of the sentence', offset: 2 },
      { title: 'Why bigger helps and does not finish', offset: 4 },
    ],
  },
  {
    title: 'The Cost of Context',
    intro: [
      'Context is the most valuable and least visible input in the whole system. A paragraph tells the model which sense of a word is active, which pronoun has an antecedent, and whether the tone is technical or conversational. It also tells the provider more than the reader may have intended.',
      'The design problem is not whether to use context but where to put the boundary and how to show it. This chapter argues for a boundary the reader can see.',
    ],
    sections: [
      { title: 'What a paragraph knows', offset: 0 },
      { title: 'Selection-only reading', offset: 2 },
      { title: 'When context is confidential', offset: 4 },
    ],
  },
  {
    title: 'Interfaces for Partial Understanding',
    intro: [
      'A reader who understands nine tenths of a paragraph does not need the other tenth explained at length. They need the missing piece, in place, without losing the nine tenths. This is a modest goal and a difficult interface problem, because the help must be close enough to be useful, far enough not to interrupt, and easy to dismiss without a trace.',
      'Interfaces for partial understanding are mostly exercises in restraint. The interesting work happens in what the tool refuses to do.',
    ],
    sections: [
      { title: 'Anchored results', offset: 0 },
      { title: 'Pinned comparisons', offset: 2 },
      { title: 'Errors as guidance', offset: 4 },
    ],
  },
  {
    title: 'Privacy as a Reading Practice',
    intro: [
      'Privacy in a reading tool is mostly a matter of not doing things. Do not upload the document. Do not log the page. Do not send a summary of the reader’s session to a server that was never mentioned. What remains is a small, legible set of requests that happen only when the reader asks.',
      'The argument of this chapter is that privacy is not a policy document but a reading practice, and that it can be audited by the reader in a single sentence.',
    ],
    sections: [
      { title: 'A ledger, not a policy', offset: 0 },
      { title: 'What should never be uploaded', offset: 2 },
      { title: 'Choosing the terms of exchange', offset: 4 },
    ],
  },
  {
    title: 'The Long Tail of Documents',
    intro: [
      'Real reading is rarely done in the clean, well-structured documents that examples assume. Contracts have amendments in footnotes, standards have clauses that refer backward, papers have appendices that contradict their abstracts. A translation tool that works only on tidy prose is a demonstration.',
      'This chapter is about the long tail: the documents that are messy, long, and important enough that the reader cannot simply give up on them.',
    ],
    sections: [
      { title: 'Standards and contracts', offset: 0 },
      { title: 'Papers and marginal notes', offset: 2 },
      { title: 'Reading in a second language', offset: 4 },
    ],
  },
  {
    title: 'Notes for a Slow Reader',
    intro: [
      'This final chapter is a set of reminders rather than arguments. Reading slowly is not a failure of speed; it is a decision about what deserves attention. A tool can protect that decision or dissolve it.',
      'The difference is usually made in small choices: where the button sits, what the card says when it fails, and whether the page is still there when the translation arrives.',
    ],
    sections: [
      { title: 'Keep the page open', offset: 0 },
      { title: 'Stop when you have enough', offset: 2 },
      { title: 'Read the document twice', offset: 4 },
    ],
  },
];

const LONG_SENTENCES = [
  'A reader who understands a page does not read every word with the same care.',
  'Translation is a form of reading performed twice, once for meaning and once for sound.',
  'The page and the translation compete for the same square of attention.',
  'Most reading problems are attention problems wearing the costume of vocabulary.',
  'A sentence lifted out of its paragraph keeps its words and loses its work.',
  'The best translation is the one that lets the reader keep reading.',
  'Every tool that asks for a click is asking for a small piece of a larger thought.',
  'Context is not decoration; it is the set of constraints that makes a sentence mean one thing rather than another.',
  'Readers rarely need the whole document explained, and almost always need one passage made clear.',
  'A translation that arrives in another window arrives without the page.',
  'The dictionary answers what a word can mean, not what it means here.',
  'Machines are patient with ambiguity in a way that people are not.',
  'A model that sees one sentence can be confident and wrong at the same time.',
  'Fidelity in translation begins with knowing what the original is doing.',
  'The reader is the only participant who can see the whole page.',
  'Privacy in reading starts with the observation that reading requires no network at all.',
  'Anything that leaves the machine should be something the reader chose to send.',
  'Trust is built by small consistencies repeated until they stop being noticed.',
  'An error message is a form of navigation.',
  'The interface should disappear when the reader no longer needs it.',
  'A long document is not a long list of independent pages.',
  'Lazy rendering is a promise that the reader will not wait for what is not on screen.',
  'Scrolling is a form of skimming, and skimming is a form of deciding.',
  'An outline is a map of the author’s attention.',
  'A page number is a small contract between the reader and the document.',
  'Most documents are written to be read in an order, even when they are consulted out of order.',
  'The paragraph is the smallest unit that can carry an argument.',
  'A heading is a promise about what follows.',
  'Notes and asides are where authors keep their reservations.',
  'Terminology drifts across a long document unless someone holds it steady.',
  'The same word can be a technical term on one page and ordinary language on the next.',
  'Translation memory is useful precisely because documents repeat themselves.',
  'A reader in a second language reads more slowly and remembers more.',
  'Fluency is not comprehension, and comprehension is not agreement.',
  'The point of a reading tool is not to replace the reader but to keep the reader in place.',
  'When the help is too far away, the reader stops asking for it.',
  'When the help is too close, it becomes the thing being read.',
  'Good tools have a clear edge and a quiet interior.',
  'A translation card that can be pinned turns a moment of confusion into a page of notes.',
  'The document is never modified, and that fact is part of the design.',
  'An untranslated document is not an unread one.',
  'Every provider has its own quirks, and the reader should not have to learn them.',
  'A base URL and a model name are the whole vocabulary of connection for most services.',
  'Streaming matters because waiting is part of the cost.',
  'Stopping a request should stop the bill as well as the text.',
  'A rate limit is a message about pacing, not a verdict about quality.',
  'The difference between a network error and a bad key is the difference between trying again and fixing settings.',
  'Selection is the reader’s unit of consent.',
  'The surrounding paragraph is a convenience and a risk at the same time.',
  'A document title is cheap context with a high return.',
  'Custom instructions are how a reader keeps a vocabulary stable across a session.',
  'No conversation history is sent, and each translation stands alone.',
  'The reader should always know which model produced the words on screen.',
  'Pinned panels are a compromise between persistence and forgetting.',
  'Reading is not a task to be completed; it is a state to be maintained.',
  'The longer the document, the more the reader depends on structure.',
  'Thumbnails answer the question of where am I in a way that text cannot.',
  'Find-in-document is a way of interrogating the author’s index.',
  'Zoom is a way of admitting that the page was designed for paper.',
  'Fit-width is the default because reading is mostly a horizontal act.',
  'A reader who loses their place pays twice: once in time, once in trust.',
  'The smallest useful unit of translation is the passage that made the reader pause.',
  'The largest useful unit is the one the reader is willing to send.',
  'There is no correct default for privacy; there are only defaults the reader can see.',
  'A document that has been read carefully is a different document in memory.',
  'The page stays open, and the reader stays in it.',
];

/** Deterministic PRNG (mulberry32), so every run produces the same bytes. */
function createRng(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Deals sentences from a shuffled deck so filler text varies without repeats. */
class ProseDeck {
  constructor(sentences, seed) {
    this.sentences = sentences;
    this.rng = createRng(seed);
    this.queue = [];
    this.last = '';
  }

  refill() {
    const pool = this.sentences.slice();
    for (let i = pool.length - 1; i > 0; i -= 1) {
      const j = Math.floor(this.rng() * (i + 1));
      [pool[i], pool[j]] = [pool[j], pool[i]];
    }
    if (pool.length > 1 && pool[0] === this.last) {
      [pool[0], pool[1]] = [pool[1], pool[0]];
    }
    this.queue.push(...pool);
  }

  next() {
    if (this.queue.length === 0) this.refill();
    this.last = this.queue.shift();
    return this.last;
  }

  paragraph() {
    const count = 3 + Math.floor(this.rng() * 3);
    const sentences = [];
    for (let i = 0; i < count; i += 1) sentences.push(this.next());
    return sentences.join(' ');
  }
}

async function buildLongSample(outPath) {
  const CHAPTER_PAGES = 5;
  const TOTAL_PAGES = LONG_CHAPTERS.length * CHAPTER_PAGES; // 40

  const pdfDoc = await PDFDocument.create();
  pdfDoc.setTitle('The Long Document — 40 pages');
  pdfDoc.setAuthor('XPDF sample document');
  pdfDoc.setSubject('Synthetic long document for lazy rendering and outline review');
  pdfDoc.setCreator('xpdf tools/make-samples.mjs');
  pdfDoc.setProducer('pdf-lib');
  pdfDoc.setCreationDate(BUILD_DATE);
  pdfDoc.setModificationDate(BUILD_DATE);

  const body = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const bold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const italic = await pdfDoc.embedFont(StandardFonts.HelveticaOblique);

  const allText = [];
  for (const chapter of LONG_CHAPTERS) {
    allText.push(chapter.title, ...chapter.intro);
    for (const section of chapter.sections) allText.push(section.title);
  }
  allText.push(...LONG_SENTENCES);
  assertStandardFontSafe(body, allText, 'sample-long');

  const flow = new FlowWriter(pdfDoc, { ...PAGE, margin: MARGIN });
  const outlineEntries = [];

  for (let c = 0; c < LONG_CHAPTERS.length; c += 1) {
    const chapter = LONG_CHAPTERS[c];
    flow.startPage({ chapter: chapter.title });

    const chapterPageIndex = pdfDoc.getPageCount() - 1;
    const outlineNode = { title: chapter.title, pageIndex: chapterPageIndex, children: [] };
    outlineEntries.push(outlineNode);

    if (c === 0) {
      flow.block('The Long Document', {
        font: bold,
        size: 22,
        lineHeight: 27,
        spaceBefore: 2,
        spaceAfter: 4,
      });
      flow.block('Forty pages of reading about reading', {
        font: italic,
        size: 11.5,
        lineHeight: 16,
        color: MUTED,
        spaceAfter: 8,
      });
      flow.block('XPDF sample document · synthetic prose for the review build', {
        font: body,
        size: 8.8,
        lineHeight: 13,
        color: MUTED,
        spaceAfter: 6,
      });
      flow.rule({ width: 56, thickness: 2, color: ACCENT, spaceAfter: 18 });
    }

    flow.block(chapter.title, {
      font: bold,
      size: 17,
      lineHeight: 23,
      spaceBefore: c === 0 ? 4 : 0,
      spaceAfter: 8,
      keepWithNext: 50,
    });

    const chapterStartPage = pdfDoc.getPageCount(); // 1-based
    const chapterEndPage = chapterStartPage + CHAPTER_PAGES - 1;

    const isLastChapter = c === LONG_CHAPTERS.length - 1;

    for (const paragraph of chapter.intro) {
      flow.block(paragraph, {
        font: body,
        size: 10.5,
        lineHeight: 16.5,
        spaceAfter: 8,
        // The final chapter keeps whole paragraphs so the document ends on a
        // complete sentence instead of being cut off at the 40th page.
        split: !isLastChapter,
      });
    }

    const deck = new ProseDeck(LONG_SENTENCES, 1013 + c * 37);
    let sectionIndex = 0;

    // Fill until the chapter's last page overflows, then trim the overflow
    // page away -- every chapter therefore starts on a fresh page.
    while (pdfDoc.getPageCount() <= chapterEndPage) {
      const currentPage = pdfDoc.getPageCount();
      const pageOffset = currentPage - chapterStartPage;
      while (
        sectionIndex < chapter.sections.length &&
        chapter.sections[sectionIndex].offset <= pageOffset
      ) {
        const section = chapter.sections[sectionIndex];
        flow.block(section.title, {
          font: bold,
          size: 12,
          lineHeight: 17,
          spaceBefore: 12,
          spaceAfter: 5,
          keepWithNext: 50,
        });
        outlineNode.children.push({
          title: section.title,
          pageIndex: pdfDoc.getPageCount() - 1,
        });
        sectionIndex += 1;
      }
      flow.block(deck.paragraph(), {
        font: body,
        size: 10.5,
        lineHeight: 16.5,
        spaceAfter: 8,
        split: !isLastChapter,
      });
    }
    flow.trimTo(chapterEndPage);
  }

  if (pdfDoc.getPageCount() !== TOTAL_PAGES) {
    throw new Error(
      `sample-long: expected ${TOTAL_PAGES} pages, generated ${pdfDoc.getPageCount()}`,
    );
  }

  flow.finish({
    font: body,
    size: 8.5,
    footerLeft: 'The Long Document · XPDF sample document',
    headerFor: (meta, index) => (index === 0 ? '' : meta.chapter ?? ''),
    headerRight: 'The Long Document',
  });

  const outlineCount = buildOutline(pdfDoc, outlineEntries);

  const bytes = await pdfDoc.save();
  writeFileSync(outPath, bytes);
  return {
    pages: pdfDoc.getPageCount(),
    bytes: bytes.length,
    outlineCount,
    outlineTopLevel: outlineEntries.length,
    outlineTitles: outlineEntries.map((entry) => entry.title),
  };
}

// ---------------------------------------------------------------------------
// Entry point
// ---------------------------------------------------------------------------

async function main() {
  mkdirSync(OUT_DIR, { recursive: true });

  const en = await buildEnglishSample(join(OUT_DIR, 'sample-en.pdf'));
  const zh = await buildChineseSample(join(OUT_DIR, 'sample-zh.pdf'));
  const long = await buildLongSample(join(OUT_DIR, 'sample-long.pdf'));

  const format = (bytes) => `${(bytes / 1024).toFixed(1)} KB`;
  console.log('Generated sample PDFs in public/samples/');
  console.log(`  sample-en.pdf    ${en.pages} pages  ${format(en.bytes)}`);
  console.log(`  sample-zh.pdf    ${zh.pages} pages  ${format(zh.bytes)}  [${zh.font}]`);
  console.log(
    `  sample-long.pdf  ${long.pages} pages  ${format(long.bytes)}  ` +
      `[outline: ${long.outlineCount} entries, ${long.outlineTopLevel} top-level]`,
  );
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
