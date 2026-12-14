import { useCallback, useEffect, useRef } from 'react';
import { baseApi } from '../api/baseApi';
import { useAppDispatch } from '../app/hooks';
import {
  connectSocket,
  disconnectSocket,
  useSocketConnected,
  useSocketEvent,
  type ReturnChangedEvent,
} from './socket';

/**
 * Keeps cached lists current from live events, for as long as someone is signed in.
 * Events carry ids only: the affected queries refetch, so the server's visibility rules decide
 * what each person sees. An open return page handles its own return (see ReturnDetailPage),
 * so unsaved edits are never replaced under the user.
 */
export function useLiveUpdates() {
  const dispatch = useAppDispatch();
  const connected = useSocketConnected();
  const everConnected = useRef(false);

  useEffect(() => {
    connectSocket();
    return () => disconnectSocket();
  }, []);

  // After a reconnect, events may have been missed: refresh everything once.
  useEffect(() => {
    if (!connected) return;
    if (everConnected.current) {
      dispatch(baseApi.util.invalidateTags(['Returns', 'ReturnHistory', 'Products', 'Movements']));
    }
    everConnected.current = true;
  }, [connected, dispatch]);

  useSocketEvent(
    'return.changed',
    useCallback(
      (e: ReturnChangedEvent) =>
        dispatch(
          baseApi.util.invalidateTags([
            { type: 'Returns', id: 'LIST' },
            { type: 'ReturnHistory', id: e.id },
          ]),
        ),
      [dispatch],
    ),
  );
  const stock = useCallback(
    () => dispatch(baseApi.util.invalidateTags(['Products', 'Movements'])),
    [dispatch],
  );
  useSocketEvent('stock.changed', stock);
  useSocketEvent('product.changed', stock);
  // An Admin changed the organisation's settings: timezone, currency, N or K.
  useSocketEvent(
    'org.changed',
    useCallback(
      () => dispatch(baseApi.util.invalidateTags(['Me', 'Settings', 'Returns', 'Reports'])),
      [dispatch],
    ),
  );
}
