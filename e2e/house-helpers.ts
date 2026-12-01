import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { E2E_USER, expect } from './fixtures';

/**
 * Nossa casa no backend em memória: as duas contas usam o mesmo navegador (o armazenamento local
 * faz o papel do servidor); a troca de conta é feita pela sessão simulada, já que o cadastro pela
 * interface está coberto em nossa-casa.spec.ts.
 */

export const ANA = { id: E2E_USER.id, email: E2E_USER.email };
export const BRUNO = { id: '00000000-0000-4000-8000-0000000000b2', email: 'bruno@exemplo.com' };

export async function scan(page: Page, label: string) {
  const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze();
  const summary = results.violations.map((v) => `${v.id}: ${v.help} (${v.nodes.map((n) => n.target.join(' ')).slice(0, 3).join(' | ')})`);
  expect(summary, `Violações de acessibilidade em ${label}`).toEqual([]);
}

export async function signInAs(page: Page, who: { id: string; email: string }, path = '/#/casa') {
  await page.evaluate((u) => localStorage.setItem('clareia-memory:session', JSON.stringify(u)), who);
  await page.goto(path);
  await page.reload();
}

export async function houseOfAnaAndBruno(page: Page) {
  await page.goto('/#/casa');
  await page.evaluate((b) => {
    const users = JSON.parse(localStorage.getItem('clareia-memory:users') ?? '{}') as Record<string, unknown>;
    users[b.email] = { id: b.id, password: 'senhadobruno1', confirmed: true };
    localStorage.setItem('clareia-memory:users', JSON.stringify(users));
  }, BRUNO);
  await page.getByLabel('Como você quer aparecer').fill('Ana');
  await page.getByRole('button', { name: 'Criar casa' }).click();
  await page.getByLabel('E-mail da pessoa convidada').fill(BRUNO.email);
  await page.getByRole('button', { name: 'Criar convite' }).click();
  await expect(page.getByText('Convite criado. Você pode copiar o link.')).toBeVisible();

  await signInAs(page, BRUNO);
  await page.getByRole('link', { name: 'Revisar convite' }).click();
  await page.getByLabel('Como você quer aparecer').fill('Bruno');
  await page.getByRole('button', { name: 'Aceitar convite' }).click();
  await expect(page.getByRole('heading', { name: 'Tarefas da casa' })).toBeVisible();
}
