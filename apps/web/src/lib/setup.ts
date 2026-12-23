import type { SetupDecision, SetupKey, SetupProgress, SetupStep } from '@pousse/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from './api';

export interface Setup extends SetupProgress {
  steps: SetupStep[];
  hidden: boolean;
}

const load = () => api<Setup>('/setup');
export const useSetup = () => useQuery({ queryKey: ['setup'], queryFn: load });

/** État à jour, relu après un enregistrement pour choisir l'étape suivante. */
export function useFreshSetup() {
  const qc = useQueryClient();
  return () => qc.fetchQuery({ queryKey: ['setup'], queryFn: load, staleTime: 0 });
}

export function useSetupChoice() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (json: { step?: SetupKey; decision?: SetupDecision | null; hidden?: boolean }) => api<Setup>('/setup', { method: 'PATCH', json }),
    onSuccess: (s) => qc.setQueryData(['setup'], s),
  });
}
