import { expect, test } from './fixtures';

// Regressão (C6): ao navegar para Todas, a transferência agendada de foco para o conteúdo
// não pode fechar o menu de uma tarefa que a pessoa abriu logo em seguida.
test('menu da tarefa aberto logo após navegar para Todas não é fechado pelo foco', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/#/hoje');

  const title = 'Tarefa de regressão do menu';
  await page.getByPlaceholder('O que você precisa fazer?').fill(title);
  await page.getByPlaceholder('O que você precisa fazer?').press('Enter');
  await expect(page.getByRole('button', { name: `Abrir tarefa: ${title}` }).first()).toBeVisible();

  await page.getByRole('navigation', { name: 'Principal' }).getByRole('link', { name: 'Todas' }).click();
  await page.getByRole('button', { name: `Ações para a tarefa: ${title}` }).click();
  await page.getByRole('menuitem', { name: 'Mover para a Lixeira' }).click();

  await page.goto('/#/lixeira');
  await expect(page.getByRole('button', { name: `Restaurar tarefa: ${title}` })).toBeVisible();
});
