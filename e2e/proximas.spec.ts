import { expect, test } from './fixtures';

test('C3: a captura de Próximas mostra o destino antes de salvar', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/#/proximas');
  const captura = page.getByPlaceholder('O que você precisa fazer?');
  await expect(page.getByText(/Vai para: Amanhã/)).toBeVisible();

  await captura.fill('Pagar conta de luz');
  await page.getByRole('button', { name: 'Adicionar' }).click();
  await expect(page.getByText(/Tarefa guardada: Amanhã/)).toBeVisible();
  await expect(page.getByText('Pagar conta de luz')).toBeVisible();

  await page.getByRole('radio', { name: 'Guardar na Entrada' }).check();
  await expect(page.getByText('Vai para: Entrada')).toBeVisible();
  await captura.fill('Ligar para a dentista');
  await page.getByRole('button', { name: 'Adicionar' }).click();
  await expect(page.getByText('Tarefa guardada: Entrada.')).toBeVisible();
  await page.goto('/#/entrada');
  await expect(page.getByText('Ligar para a dentista')).toBeVisible();
});
