import { expect, test } from './fixtures';
import { ANA, BRUNO, houseOfAnaAndBruno, scan, signInAs } from './house-helpers';

/** Rotinas de Nossa casa: acordo de revezamento aceito uma vez, cobrir uma vez e concluir por Hoje. */

test('revezamento: aceite único, cobrir um dia não muda a próxima vez, concluir pela tela Hoje', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await houseOfAnaAndBruno(page);

  // Ana propõe revezar o lixo todo dia, começando por ela.
  await signInAs(page, ANA);
  await page.getByText('Nova rotina', { exact: true }).click();
  await page.getByLabel('Nova rotina da casa').fill('Tirar o lixo');
  await page.getByRole('radio', { name: 'Todo dia' }).check();
  await page.getByRole('radio', { name: 'Revezamos' }).check();
  await expect(page.getByRole('radio', { name: 'Eu', exact: true })).toBeChecked();
  await page.getByRole('button', { name: 'Adicionar rotina' }).click();
  await expect(page.getByText('Acordo enviado.', { exact: false })).toBeVisible();
  const rotinas = page.getByRole('list', { name: 'Rotinas ativas' });
  await expect(rotinas).toContainText('Aguardando Bruno aceitar o acordo.');
  await scan(page, 'Rotinas da casa com acordo pendente (360 px)');

  // Bruno recebe o aviso, aceita uma vez e cobre a vez de hoje da Ana.
  await signInAs(page, BRUNO);
  await page.getByRole('link', { name: 'Ana propôs um acordo para a rotina “Tirar o lixo”.', exact: false }).click();
  await expect(page.getByRole('heading', { name: 'Rotinas da casa' })).toBeFocused();
  await rotinas.getByRole('button', { name: 'Aceitar acordo' }).click();
  const vezes = page.getByRole('list', { name: 'Próximas vezes de Tirar o lixo' });
  const hoje = vezes.getByRole('listitem').filter({ hasText: 'Hoje:' });
  await expect(hoje).toContainText('vez de Ana');
  await expect(vezes.getByRole('listitem').nth(1)).toContainText('sua vez');
  await expect(vezes.getByRole('listitem').nth(2)).toContainText('vez de Ana');
  await hoje.getByRole('button', { name: 'Eu cubro esta vez' }).click();
  await expect(hoje).toContainText('você cobre esta vez');
  await expect(vezes.getByRole('listitem').nth(1)).toContainText('sua vez');
  await expect(vezes.getByRole('listitem').nth(2)).toContainText('vez de Ana');
  await scan(page, 'Rotinas da casa com vezes (360 px)');

  await page.goto('/#/hoje');
  const hojeCasa = page.getByRole('region', { name: 'Nossa casa · com você' });
  await expect(hojeCasa).toContainText('Tirar o lixo');
  await expect(hojeCasa).toContainText('você cobre esta vez');
  await scan(page, 'Hoje com vez de rotina (360 px)');
  await hojeCasa.getByRole('button', { name: 'Feito' }).click();
  await expect(page.getByRole('heading', { name: 'Nossa casa · com você' })).toHaveCount(0);

  // Ana vê o mesmo combinado: hoje feito por Bruno, amanhã continua sendo a vez dele.
  await signInAs(page, ANA, '/#/hoje');
  await expect(page.getByRole('heading', { name: 'Nossa casa · com você' })).toHaveCount(0);
  await page.goto('/#/casa');
  await expect(hoje).toContainText('Bruno cobre esta vez · feita por Bruno');
  await expect(hoje.getByRole('button')).toHaveCount(0);
  await expect(vezes.getByRole('listitem').nth(1)).toContainText('vez de Bruno');
  await expect(vezes.getByRole('listitem').nth(1).getByRole('button', { name: 'Eu cubro esta vez' })).toBeVisible();
});
