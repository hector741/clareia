import { expect, test } from './fixtures';

/**
 * C4: no modo "Ir às compras", em 360 × 800, com orçamento, um produto e um Pomodoro pausado,
 * o primeiro produto e a caixa de seleção aparecem sem rolar e respondem ao toque.
 */
test('C4: modo corredor em 360 × 800 mostra o primeiro produto e a caixa sem rolar', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });

  await page.goto('/');
  await page.getByRole('textbox', { name: 'Nova tarefa' }).fill('Revisar mercado');
  await page.getByRole('textbox', { name: 'Nova tarefa' }).press('Enter');
  await page.getByRole('button', { name: 'Iniciar temporizador: Revisar mercado' }).click();
  const painel = page.getByRole('region').filter({ has: page.getByRole('timer') });
  await painel.getByRole('button', { name: 'Pausar' }).click();
  await expect(painel).toHaveAttribute('data-paused', 'true');

  await page.goto('/#/compras/produtos');
  await page.getByLabel('Nome do mercado').fill('Mercado Central');
  await page.getByRole('button', { name: 'Cadastrar mercado' }).click();
  await expect(page.getByText('Mercado cadastrado.')).toBeVisible();

  await page.goto('/#/compras');
  await page.getByRole('main').getByRole('button', { name: 'Nova lista' }).first().click();
  const listDialog = page.getByRole('dialog');
  await listDialog.getByLabel('Mercado', { exact: true }).selectOption({ label: 'Mercado Central' });
  await listDialog.getByLabel('Orçamento (R$)').fill('50,00');
  await listDialog.getByRole('button', { name: 'Criar lista' }).click();
  await expect(page).toHaveURL(/#\/compras\/listas\/[0-9a-f-]+$/);

  await page.getByRole('textbox', { name: 'Adicionar item', exact: true }).fill('Café');
  await page.getByRole('button', { name: 'Adicionar', exact: true }).click();
  await expect(page.getByRole('listitem').filter({ hasText: 'Café' }).first()).toBeVisible();

  await page.getByRole('button', { name: 'Ir às compras' }).click();
  await expect(page.getByRole('region', { name: 'Saldo compacto do carrinho' })).toContainText('No carrinho');

  const row = page.getByRole('listitem').filter({ hasText: 'Café' }).first();
  const checkbox = row.getByRole('checkbox');
  const box = await checkbox.boundingBox();
  expect(box, 'a caixa de seleção existe').not.toBeNull();
  expect(box!.y).toBeGreaterThanOrEqual(0);
  expect(box!.y + box!.height).toBeLessThanOrEqual(800);

  // Nenhum outro elemento (painel do Pomodoro, navegação) cobre o centro da caixa.
  const ponto = { x: box!.x + box!.width / 2, y: box!.y + box!.height / 2 };
  const cobertoPorOutro = await page.evaluate(
    (p: { x: number; y: number }) => !document.elementFromPoint(p.x, p.y)?.closest('li')?.textContent?.includes('Café'),
    ponto,
  );
  expect(cobertoPorOutro).toBe(false);

  await checkbox.check();
  await expect(row).toContainText('No carrinho');
});
