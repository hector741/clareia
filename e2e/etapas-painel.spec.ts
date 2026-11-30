import { expect, test } from './fixtures';

/** C2: a próxima etapa aparece no painel da tarefa em execução e é marcada sem abrir o editor. */
test('C2: marca a próxima etapa no painel do temporizador, sem editor nem relógio extra', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');

  await page.getByRole('textbox', { name: 'Nova tarefa' }).fill('Entregar as fotos do apartamento');
  await page.getByRole('button', { name: 'Mais detalhes' }).click();
  const dialog = page.getByRole('dialog');
  for (const etapa of ['Escolher as fotos', 'Abrir a pasta do ensaio', 'Enviar o link']) {
    await dialog.getByRole('textbox', { name: 'Nova etapa' }).fill(etapa);
    await dialog.getByRole('button', { name: 'Adicionar etapa' }).click();
  }
  await dialog.getByRole('button', { name: 'Salvar' }).last().click();
  await expect(dialog).toHaveCount(0);

  const linha = page.getByRole('listitem').filter({ has: page.getByRole('button', { name: 'Abrir tarefa: Entregar as fotos do apartamento' }) });
  await linha.getByRole('button', { name: 'Iniciar temporizador: Entregar as fotos do apartamento' }).click();

  const painel = page.getByRole('region').filter({ has: page.getByRole('timer') });
  await expect(painel.getByText('Escolher as fotos')).toBeVisible();
  await painel.getByRole('button', { name: 'Marcar etapa como feita' }).click();
  await expect(painel.getByText('Abrir a pasta do ensaio')).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(linha).toContainText('1 de 3 etapas');
});
