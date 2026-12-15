import type { Variety } from '@pousse/shared';
import { useQuery } from '@tanstack/react-query';
import { api } from './api';

export const useVarieties = () => useQuery({ queryKey: ['varieties'], queryFn: () => api<Variety[]>('/varieties') });
