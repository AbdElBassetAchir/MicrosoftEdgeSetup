import { useEffect, useReducer } from 'react';
import type { KitEvent } from '../types';
import { apiUrl } from '../utils/backend';
import { parseKitEvent } from '../utils/events';

export interface KitStreamState
{
	frame?: number;
}

type Action = { kind: 'event'; event: KitEvent };

const initialState: KitStreamState = {};

function reducer(state: KitStreamState, action: Action): KitStreamState
{
	if (action.event.type === 'frame')
	{
		return { frame: action.event.frame };
	}

	if (action.event.type === 'status')
	{
		return { frame: action.event.frame };
	}

	return state;
}

export function useEventStream(base: string | null): KitStreamState
{
	const [state, dispatch] = useReducer(reducer, initialState);

	useEffect(() =>
	{
		if (base === null)
		{
			return;
		}

		const source = new EventSource(apiUrl('/events'));

		source.onmessage = (message: MessageEvent<string>) =>
		{
			const event = parseKitEvent(message.data);
			if (event !== null)
			{
				dispatch({ kind: 'event', event });
			}
		};

		return () => source.close();
	}, [base]);

	return state;
}
