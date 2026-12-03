import type { KitEvent } from '../types';

const knownTypes: KitEvent['type'][] = ['status', 'frame', 'error', 'warning'];

export function parseKitEvent(data: string): KitEvent | null
{
	try
	{
		const parsed = JSON.parse(data) as { type?: unknown };
		if (typeof parsed.type !== 'string' || !knownTypes.includes(parsed.type as KitEvent['type']))
		{
			return null;
		}

		return parsed as KitEvent;
	}
	catch
	{
		return null;
	}
}
