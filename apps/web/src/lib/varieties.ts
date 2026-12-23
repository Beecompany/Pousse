import type { Variety } from '@pousse/shared';
import { useQuery } from '@tanstack/react-query';
import { api } from './api';

/** Une réponse gardée hors ligne avant l'ajout du froid n'a pas `coldDays`. */
const withCold = (list: Variety[]) => list.map((v) => ({ ...v, coldDays: v.coldDays ?? 0 }));

export const useVarieties = () => useQuery({ queryKey: ['varieties'], queryFn: () => api<Variety[]>('/varieties'), select: withCold });
