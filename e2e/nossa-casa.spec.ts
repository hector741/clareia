import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';

/**
 * Nossa casa no backend em memória: valida a interface e o percurso entre contas no mesmo
 * navegador. Não comprova RLS nem as funções SQL do Supabase.
 */

async function scan(page: Page, label: string) {
  const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze();
  const summary = results.violations.map((v) => `${v.id}: ${v.help} (${v.nodes.map((n) => n.target.join(' ')).slice(0, 3).join(' | ')})`);
  expect(summary, `Violações de acessibilidade em ${label}`).toEqual([]);
}

test('convite por link: conta errada, cadastro, confirmação em outra aba, revisão e aceite', async ({ page, context }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto('/#/casa');
  await page.getByLabel('Como você quer aparecer').fill('Ana');
  await page.getByRole('button', { name: 'Criar casa' }).click();
  await expect(page.getByRole('heading', { name: 'Nossa casa · Pessoas' })).toBeVisible();

  await page.getByLabel('E-mail da pessoa convidada').fill('bruno@exemplo.com');
  await page.getByRole('button', { name: 'Criar convite' }).click();
  await expect(page.getByText('Convite criado. Você pode copiar o link.')).toBeVisible();
  await expect(page.getByText('Envio por e-mail não configurado', { exact: false }).first()).toBeVisible();
  await scan(page, 'Nossa casa com convite criado (360 px)');
  const link = await page.getByLabel('Link do convite').inputValue();
  expect(link).toMatch(/\?convite=[0-9a-f]{64}#\/casa\/convite$/);

  // Quem convidou abre o próprio link: o convite é de outra identidade e nada muda.
  await page.goto(link);
  await expect(page.getByRole('heading', { name: 'Entre com a conta do e-mail convidado para continuar.' })).toBeVisible();
  expect(page.url()).not.toContain('convite=');
  await page.getByRole('button', { name: 'Sair e entrar com outra conta' }).click();
  await expect(page.getByText('Você abriu um convite para Nossa casa.', { exact: false })).toBeVisible();

  // Conta nova com o e-mail convidado. Criar a conta não entra na casa.
  await page.getByRole('button', { name: 'Criar conta' }).click();
  await page.getByLabel('E-mail').fill('bruno@exemplo.com');
  await page.getByLabel('Senha', { exact: true }).fill('senhadobruno1');
  await page.getByLabel('Repita a senha').fill('senhadobruno1');
  await page.getByRole('button', { name: 'Criar conta' }).click();
  await expect(page.getByRole('heading', { name: 'Confira seu e-mail' })).toBeVisible();

  // Confirmação em outra aba, sem o token desta: o convite aparece pela identidade verificada.
  const other = await context.newPage();
  await other.setViewportSize({ width: 360, height: 800 });
  await other.goto(`/?token_hash=${encodeURIComponent('memory:bruno@exemplo.com')}&type=email`);
  await other.getByRole('button', { name: 'Confirmar e-mail' }).click();
  await expect(other.getByRole('heading', { name: 'Hoje', level: 1 })).toBeVisible();

  await other.goto('/#/casa');
  await expect(other.getByRole('heading', { name: 'Convites recebidos' })).toBeVisible();
  await expect(other.getByRole('heading', { name: 'Criar Nossa casa' })).toBeVisible();
  await other.getByRole('link', { name: 'Revisar convite' }).click();
  await expect(other.getByRole('heading', { name: 'Revise o convite antes de entrar na casa.' })).toBeVisible();
  await expect(other.getByText(/Ana convidou você para Nossa casa/)).toBeVisible();
  await scan(other, 'revisão do convite (360 px)');

  await other.getByLabel('Como você quer aparecer').fill('Bruno');
  await other.getByRole('button', { name: 'Aceitar convite' }).click();
  await expect(other.getByText('Vocês agora compartilham as tarefas desta casa.')).toBeVisible();
  await expect(other.getByRole('heading', { name: 'Nossa casa · Pessoas' })).toBeVisible();
  const pessoas = other.getByRole('region', { name: 'Nossa casa · Pessoas' });
  await expect(pessoas).toContainText('Ana');
  await expect(pessoas).toContainText('Bruno (você)');
  // Quem participa sem administrar não vê a gestão de convites.
  await expect(other.getByRole('heading', { name: 'Pessoas e convites' })).toHaveCount(0);
  // As tarefas pessoais de Bruno continuam vazias: nada da conta de Ana foi compartilhado.
  await other.goto('/#/todas');
  await expect(other.getByRole('main')).not.toContainText('Ana');
});

test('sair da casa pede confirmação e preserva a conta', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/#/casa');
  await page.getByRole('button', { name: 'Criar casa' }).click();
  await expect(page.getByRole('heading', { name: 'Nossa casa · Pessoas' })).toBeVisible();

  await page.getByRole('button', { name: 'Sair da casa' }).click();
  const dialog = page.getByRole('alertdialog');
  await expect(dialog).toContainText('Você é a última pessoa: a casa será encerrada');
  await dialog.getByRole('button', { name: 'Sair da casa' }).click();
  await expect(page.getByText('Você saiu da casa.', { exact: false })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Criar Nossa casa' })).toBeVisible();
});
