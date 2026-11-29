'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { getMonthlyNote, saveMonthlyNote } from '@/lib/monthlyNotesApi';

export type MonthlyNoteStatus = 'loading' | 'load-error' | 'idle' | 'saving' | 'saved' | 'error';

interface NoteState {
  month: string | null; // 이 값이 지금 달과 다르면 아직 불러오는 중
  note: string;
  status: Exclude<MonthlyNoteStatus, 'loading'>;
}

// 이번 달 한 줄 불러오기·저장 (#316). 칸을 벗어날 때(blur) 저장하고, 달을 넘기거나 창을 닫을 때 바뀐 것이 남았으면 저장한다.
// saved·draft는 loadedMonth 달의 글이다. 불러오기 전이나 실패했을 때는 loadedMonth가 null이라 아무 달에도 저장하지 않는다(#335).
export function useMonthlyNote(month: string) {
  const [state, setState] = useState<NoteState>({ month: null, note: '', status: 'idle' });
  const loadedMonth = useRef<string | null>(null); // saved·draft가 어느 달의 글인지
  const saved = useRef(''); // 서버에 있는 글
  const draft = useRef(''); // 지금 칸의 글(정리할 때 읽는다)

  // 달이 바뀌면 그 달의 한 줄을 불러온다. 떠나는 달에 저장 안 된 글이 있으면 먼저 저장한다
  useEffect(() => {
    let isCurrent = true;
    void getMonthlyNote(month).then(({ note, error }) => {
      if (!isCurrent) return;
      // 못 불러오면 칸을 잠근다. 빈 칸에 새로 적어 저장하면 서버의 원래 글을 덮기 때문이다
      if (error) {
        setState({ month, note: '', status: 'load-error' });
        return;
      }
      loadedMonth.current = month;
      saved.current = note;
      draft.current = note;
      setState({ month, note, status: 'idle' });
    });
    return () => {
      isCurrent = false;
      if (loadedMonth.current === month && draft.current.trim() !== saved.current.trim()) void saveMonthlyNote(month, draft.current);
      // 다음 달을 불러올 때까지 이 달의 글이 다른 달로 저장되지 않게 비운다
      loadedMonth.current = null;
      saved.current = '';
      draft.current = '';
    };
  }, [month]);

  const commit = useCallback(async () => {
    if (loadedMonth.current !== month) return;
    const text = draft.current;
    if (text.trim() === saved.current.trim()) return;
    // 저장 중에 달을 넘기면 결과는 떠난 달 것이라 지금 달 안내에 쓰지 않는다
    setState((current) => (current.month === month ? { ...current, status: 'saving' } : current));
    const ok = await saveMonthlyNote(month, text);
    if (ok && loadedMonth.current === month) saved.current = text.trim();
    setState((current) => (current.month === month ? { ...current, status: ok ? 'saved' : 'error' } : current));
  }, [month]);

  const isLoaded = state.month === month;
  return {
    note: isLoaded ? state.note : '',
    status: (isLoaded ? state.status : 'loading') as MonthlyNoteStatus,
    change: (value: string) => {
      if (loadedMonth.current !== month) return;
      draft.current = value;
      setState((current) => ({ ...current, note: value }));
    },
    commit: () => void commit(),
  };
}
