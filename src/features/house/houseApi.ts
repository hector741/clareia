import { backend, type HouseApi } from '../../backend';
import { toAppError } from '../../db';
import { HouseFailure } from '../../domain/house/rules';

export function houseApi(): HouseApi {
  if (!backend) throw new Error('Backend não configurado');
  return backend.house;
}

export function houseErrorMessage(error: unknown): string {
  return error instanceof HouseFailure ? error.message : toAppError(error).message;
}

export function formatDay(iso: string): string {
  return new Date(iso).toLocaleDateString('pt-BR', { day: 'numeric', month: 'long' });
}
