export interface ParsedKeyValue
{
	kind: 'kv';
	key: string;
	value: string;
	copyValue: string;
}

export interface ParsedBullet
{
	kind: 'bullet';
	text: string;
}

export interface ParsedNumbered
{
	kind: 'numbered';
	number: string;
	text: string;
}

export interface ParsedCallout
{
	kind: 'callout';
	label: string;
	text: string;
}

export interface ParsedCode
{
	kind: 'code';
	language: 'c' | 'sh';
	code: string;
}

export interface ParsedLabel
{
	kind: 'label';
	text: string;
}

export interface ParsedParagraph
{
	kind: 'paragraph';
	text: string;
}

export type ParsedItem =
	| ParsedKeyValue
	| ParsedBullet
	| ParsedNumbered
	| ParsedCallout
	| ParsedCode
	| ParsedLabel
	| ParsedParagraph;

export interface ParsedSubsection
{
	title: string;
	items: ParsedItem[];
}

export interface ParsedSection
{
	title: string;
	items: ParsedItem[];
	subsections: ParsedSubsection[];
}

export interface ParsedDocument
{
	title: string;
	subtitle: string;
	shortTitle: string;
	sections: ParsedSection[];
}

function isMajorHeading(line: string): boolean
{
	if (line.length === 0 || line.length > 64)
	{
		return false;
	}

	if (line.startsWith('-') || line.startsWith('*') || line.startsWith('•') || line.startsWith('#'))
	{
		return false;
	}

	if (line.includes(': ') || line.endsWith('.') || line.endsWith(':'))
	{
		return false;
	}

	if (!/^[A-ZÀÈÉÌÒÙ]{2,}/.test(line))
	{
		return false;
	}

	const tokens = line.split(/\s+/);
	return tokens.every((token) => !/[a-zàèéìòù]/.test(token) || /\.[a-z0-9]{1,5}$/i.test(token));
}

function sentenceCase(text: string): string
{
	if (text.length === 0)
	{
		return text;
	}

	return text.charAt(0).toUpperCase() + text.slice(1).toLowerCase();
}

function toShortTitle(title: string, subtitle: string): string
{
	const pageMatch = /^PAGINA\s+(\d+)\s*[–-]\s*(.+)$/i.exec(title);

	if (pageMatch)
	{
		return `${pageMatch[1]} · ${sentenceCase(pageMatch[2].trim())}`;
	}

	if (subtitle.length > 0)
	{
		return `1 · ${sentenceCase(title)}`;
	}

	return sentenceCase(title);
}

function extractCopyValue(key: string, value: string): string
{
	if (key.toLowerCase().includes('password'))
	{
		const match = /^(\S+)\s+\(\d+\s+caratteri\)$/i.exec(value);

		if (match)
		{
			return match[1];
		}
	}

	return value;
}

function parseKeyValue(line: string): ParsedKeyValue | null
{
	const match = /^([^:]{1,46}):\s+(.+)$/.exec(line);

	if (!match)
	{
		return null;
	}

	const key = match[1].trim();
	const value = match[2].trim();

	if (key.includes('→') || value.length === 0)
	{
		return null;
	}

	return {
		kind: 'kv',
		key,
		value,
		copyValue: extractCopyValue(key, value)
	};
}

function startsStructuralElement(rawLine: string): boolean
{
	const trimmed = rawLine.trim();

	if (trimmed.length === 0)
	{
		return true;
	}

	if (/^ {4}/.test(rawLine))
	{
		return true;
	}

	if (/^[-*•]\s+/.test(trimmed) || /^\d+[.)]\s+/.test(trimmed))
	{
		return true;
	}

	if (trimmed.startsWith('#include') || /^[-=]{3,}$/.test(trimmed))
	{
		return true;
	}

	if (/^(Nota|Attenzione|Importante|Avviso):\s+/i.test(trimmed))
	{
		return true;
	}

	if (isMajorHeading(trimmed))
	{
		return true;
	}

	return (trimmed.endsWith(':') && trimmed.length <= 60) || parseKeyValue(trimmed) !== null;
}

function isCStart(trimmed: string): boolean
{
	return trimmed.startsWith('#include')
		|| /^(static\s+)?(int|void|char|long|size_t)\s+\w+\s*\(/.test(trimmed);
}

function collectCBlock(lines: string[], startIndex: number): { code: string; nextIndex: number }
{
	const collected: string[] = [];
	let braceDepth = 0;
	let sawBrace = false;
	let index = startIndex;

	while (index < lines.length)
	{
		const raw = lines[index];
		const trimmed = raw.trim();

		if (sawBrace && braceDepth === 0 && trimmed.length === 0)
		{
			let lookAhead = index + 1;

			while (lookAhead < lines.length && lines[lookAhead].trim().length === 0)
			{
				lookAhead += 1;
			}

			if (lookAhead >= lines.length)
			{
				break;
			}

			const nextTrimmed = lines[lookAhead].trim();
			const continuesC = isCStart(nextTrimmed)
				|| nextTrimmed.startsWith('/*')
				|| nextTrimmed.startsWith('#define');

			if (!continuesC)
			{
				break;
			}
		}

		collected.push(raw);

		for (const ch of trimmed)
		{
			if (ch === '{')
			{
				braceDepth += 1;
				sawBrace = true;
			}
			else if (ch === '}' && braceDepth > 0)
			{
				braceDepth -= 1;
			}
		}

		index += 1;

		if (sawBrace && braceDepth === 0)
		{
			let lookAhead = index;

			while (lookAhead < lines.length && lines[lookAhead].trim().length === 0)
			{
				lookAhead += 1;
			}

			if (lookAhead >= lines.length)
			{
				break;
			}

			const nextTrimmed = lines[lookAhead].trim();
			const continuesC = isCStart(nextTrimmed) || nextTrimmed.startsWith('/*');

			if (!continuesC)
			{
				break;
			}
		}
	}

	while (collected.length > 0 && collected[collected.length - 1].trim().length === 0)
	{
		collected.pop();
	}

	return { code: collected.join('\n'), nextIndex: index };
}

function collectIndentedBlock(lines: string[], startIndex: number): { code: string; nextIndex: number }
{
	const collected: string[] = [];
	let index = startIndex;

	while (index < lines.length)
	{
		const raw = lines[index];

		if (raw.trim().length === 0)
		{
			let lookAhead = index + 1;

			while (lookAhead < lines.length && lines[lookAhead].trim().length === 0)
			{
				lookAhead += 1;
			}

			if (lookAhead < lines.length && /^ {4}/.test(lines[lookAhead]))
			{
				collected.push('');
				index += 1;
				continue;
			}

			break;
		}

		if (!/^ {4}/.test(raw))
		{
			break;
		}

		collected.push(raw.replace(/^ {4}/, ''));
		index += 1;
	}

	return { code: collected.join('\n'), nextIndex: index };
}

function collectWrappedText(
	lines: string[],
	startIndex: number,
	firstText: string
): { text: string; nextIndex: number }
{
	const parts = [firstText];
	let index = startIndex + 1;

	while (index < lines.length)
	{
		const raw = lines[index];
		const trimmed = raw.trim();

		if (startsStructuralElement(raw))
		{
			break;
		}

		if (index + 1 < lines.length && /^[-=]{3,}$/.test(lines[index + 1].trim()))
		{
			break;
		}

		parts.push(trimmed);
		index += 1;

		if (trimmed.endsWith(':'))
		{
			break;
		}
	}

	return { text: parts.join(' '), nextIndex: index };
}

export function parseStructuredText(raw: string, fallbackTitle: string): ParsedDocument
{
	const lines = raw.replace(/\r\n/g, '\n').split('\n');
	const firstIndex = lines.findIndex((line) => line.trim().length > 0);

	if (firstIndex < 0)
	{
		return { title: fallbackTitle, subtitle: '', shortTitle: fallbackTitle, sections: [] };
	}

	let title = fallbackTitle;
	let subtitle = '';
	let bodyStart = firstIndex;

	for (let offset = firstIndex; offset < Math.min(lines.length, firstIndex + 4); offset += 1)
	{
		if (/^={3,}$/.test(lines[offset].trim()))
		{
			const headerLines = lines
				.slice(firstIndex, offset)
				.map((item) => item.trim())
				.filter((item) => item.length > 0);

			if (headerLines.length >= 1)
			{
				title = headerLines[0];
				subtitle = headerLines.slice(1).join(' · ');
				bodyStart = offset + 1;
			}
			break;
		}
	}

	if (bodyStart === firstIndex)
	{
		const firstLine = lines[firstIndex].trim();
		const hasMore = lines.slice(firstIndex + 1).some((line) => line.trim().length > 0);

		if (hasMore && isMajorHeading(firstLine))
		{
			title = firstLine;
			bodyStart = firstIndex + 1;
		}
	}

	const sections: ParsedSection[] = [];
	let currentSection: ParsedSection | null = null;
	let currentSubsection: ParsedSubsection | null = null;

	const ensureSection = (): ParsedSection =>
	{
		if (!currentSection)
		{
			currentSection = { title: '', items: [], subsections: [] };
			sections.push(currentSection);
		}

		return currentSection;
	};

	const pushItem = (item: ParsedItem): void =>
	{
		if (currentSubsection)
		{
			currentSubsection.items.push(item);
		}
		else
		{
			ensureSection().items.push(item);
		}
	};

	let index = bodyStart;

	while (index < lines.length)
	{
		const rawLine = lines[index];
		const trimmed = rawLine.trim();

		if (trimmed.length === 0 || trimmed === 'FINE')
		{
			index += 1;
			continue;
		}

		if (index + 1 < lines.length && /^[-=]{3,}$/.test(lines[index + 1].trim()))
		{
			currentSection = { title: trimmed, items: [], subsections: [] };
			sections.push(currentSection);
			currentSubsection = null;
			index += 2;
			continue;
		}

		if (isCStart(trimmed))
		{
			const block = collectCBlock(lines, index);
			pushItem({ kind: 'code', language: 'c', code: block.code });
			index = block.nextIndex;
			continue;
		}

		if (/^ {4}/.test(rawLine))
		{
			const block = collectIndentedBlock(lines, index);
			pushItem({ kind: 'code', language: 'sh', code: block.code });
			index = block.nextIndex;
			continue;
		}

		const subMatch = /^\d+\)\s+(.+)$/.exec(trimmed);

		if (subMatch)
		{
			const section = ensureSection();
			const subTitle = trimmed.endsWith(':') ? trimmed.slice(0, -1) : trimmed;
			currentSubsection = { title: subTitle, items: [] };
			section.subsections.push(currentSubsection);
			index += 1;
			continue;
		}

		if (isMajorHeading(trimmed))
		{
			currentSection = { title: trimmed, items: [], subsections: [] };
			sections.push(currentSection);
			currentSubsection = null;
			index += 1;
			continue;
		}

		const bulletMatch = /^[-*•]\s+(.+)$/.exec(trimmed);

		if (bulletMatch)
		{
			const body = bulletMatch[1].trim();
			const kv = parseKeyValue(body);

			if (kv)
			{
				pushItem(kv);
				index += 1;
			}
			else
			{
				const wrapped = body.endsWith(':')
					? { text: body, nextIndex: index + 1 }
					: collectWrappedText(lines, index, body);
				pushItem({ kind: 'bullet', text: wrapped.text });
				index = wrapped.nextIndex;
			}
			continue;
		}

		const numMatch = /^(\d+)\.\s+(.+)$/.exec(trimmed);

		if (numMatch)
		{
			const wrapped = collectWrappedText(lines, index, numMatch[2].trim());
			pushItem({ kind: 'numbered', number: numMatch[1], text: wrapped.text });
			index = wrapped.nextIndex;
			continue;
		}

		const calloutMatch = /^(Nota|Attenzione|Importante|Avviso):\s+(.+)$/i.exec(trimmed);

		if (calloutMatch)
		{
			const wrapped = collectWrappedText(lines, index, calloutMatch[2].trim());
			pushItem({ kind: 'callout', label: calloutMatch[1], text: wrapped.text });
			index = wrapped.nextIndex;
			continue;
		}

		if (trimmed.endsWith(':') && trimmed.length <= 60 && !trimmed.includes('→'))
		{
			pushItem({ kind: 'label', text: trimmed.slice(0, -1) });
			index += 1;
			continue;
		}

		if (currentSubsection === null && !trimmed.endsWith('.'))
		{
			const kv = parseKeyValue(trimmed);

			if (kv)
			{
				pushItem(kv);
				index += 1;
				continue;
			}
		}

		const wrapped = collectWrappedText(lines, index, trimmed);
		pushItem({ kind: 'paragraph', text: wrapped.text });
		index = wrapped.nextIndex;
	}

	return {
		title,
		subtitle,
		shortTitle: toShortTitle(title, subtitle),
		sections
	};
}
