import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { ANA, BRUNO, houseOfAnaAndBruno, scan, signInAs } from './house-helpers';

/** Tarefas compartilhadas de Nossa casa no backend em memória. */

const row = (page: Page, title: string) =>
  page.getByRole('listitem').filter({ has: page.getByRole('link', { name: title, exact: true }) });

test('propor, contrapropor, assumir e concluir a partir de Hoje, sem cópia pessoal', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await houseOfAnaAndBruno(page);
  const today = await page.evaluate(() => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  });
  const later = await page.evaluate(() => {
    const d = new Date(Date.now() + 3 * 86_400_000);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  });

  // Ana propõe uma tarefa a Bruno e deixa outra para dividir.
  await signInAs(page, ANA);
  await page.getByLabel('Nova tarefa da casa').fill('Trocar o gás');
  await page.getByRole('radio', { name: 'Propor a Bruno' }).check();
  await page.getByLabel('Prazo (opcional)').fill(today);
  await page.getByRole('button', { name: 'Adicionar tarefa' }).click();
  await expect(page.getByText('Pedido enviado.', { exact: false })).toBeVisible();
  const aCombinar = page.getByRole('list', { name: 'Tarefas a combinar' });
  await expect(aCombinar).toContainText('Esta tarefa ainda está para combinar. Aguardando resposta de Bruno.');

  await page.getByLabel('Nova tarefa da casa').fill('Lavar a louça');
  await page.getByRole('radio', { name: 'Deixar para dividir' }).check();
  await page.getByRole('button', { name: 'Adicionar tarefa' }).click();
  await expect(row(page, 'Lavar a louça')).toContainText('Para dividir');
  await scan(page, 'Nossa casa com tarefas (360 px)');

  // Bruno vê o aviso e o pedido; a proposta pendente não entra no Hoje dele.
  await signInAs(page, BRUNO, '/#/hoje');
  await expect(page.getByRole('heading', { name: 'Nossa casa · com você' })).toHaveCount(0);
  await page.goto('/#/casa');
  await expect(page.getByRole('heading', { name: /Avisos da casa \(1\)/ })).toBeVisible();
  await expect(page.getByText('Ana enviou um pedido sobre “Trocar o gás”.')).toBeVisible();
  const pedido = row(page, 'Trocar o gás');
  await expect(pedido).toContainText('Ana propôs que você faça');
  await pedido.getByRole('button', { name: 'Combinar outro momento' }).click();
  await pedido.getByLabel('Outro dia para fazer').fill(later);
  await pedido.getByRole('button', { name: 'Enviar outro momento' }).click();
  await expect(pedido).toContainText('Aguardando resposta de Ana.');

  // Bruno assume a tarefa livre e conclui pela tela Hoje.
  await row(page, 'Lavar a louça').getByRole('button', { name: 'Eu faço' }).click();
  await expect(row(page, 'Lavar a louça')).toContainText('Com você');
  await page.goto('/#/hoje');
  const hojeCasa = page.getByRole('region', { name: 'Nossa casa · com você' });
  await expect(hojeCasa).toContainText('Lavar a louça');
  await expect(hojeCasa).not.toContainText('Trocar o gás');
  await scan(page, 'Hoje com tarefa da casa (360 px)');
  await hojeCasa.getByRole('button', { name: 'Concluir' }).click();
  await expect(page.getByRole('heading', { name: 'Nossa casa · com você' })).toHaveCount(0);
  await page.goto('/#/todas');
  await expect(page.getByRole('main')).not.toContainText('Lavar a louça');

  // Ana aceita o outro momento e vê a mesma tarefa concluída por Bruno.
  await signInAs(page, ANA);
  const contra = row(page, 'Trocar o gás');
  await expect(contra).toContainText('Bruno propôs outro momento');
  await contra.getByRole('button', { name: 'Aceitar' }).click();
  await expect(row(page, 'Trocar o gás')).toContainText('Com Bruno');
  await page.getByText('Concluídas e canceladas (1)').click();
  await page.getByRole('link', { name: 'Lavar a louça' }).click();
  await expect(page.getByRole('heading', { name: 'Lavar a louça', level: 1 })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Situação' })).toContainText('Concluída');
  await page.getByText('Histórico').click();
  await expect(page.getByText('Bruno concluiu')).toBeVisible();
  await page.getByLabel('Comentário', { exact: true }).fill('Valeu!');
  await page.getByRole('button', { name: 'Comentar' }).click();
  await expect(page.getByText('Ana: Valeu!')).toBeVisible();
  await scan(page, 'detalhe da tarefa da casa (360 px)');
});

test('fazemos juntos: cada pessoa assume a sua parte; concluir a tarefa é decisão explícita', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await houseOfAnaAndBruno(page);
  await signInAs(page, ANA);
  await page.getByLabel('Nova tarefa da casa').fill('Limpar a cozinha');
  await page.getByRole('radio', { name: 'Fazemos juntos' }).check();
  await page.getByLabel('Partes (uma por linha)').fill('Lavar a louça\nLimpar o fogão');
  await page.getByRole('button', { name: 'Adicionar tarefa' }).click();
  await expect(row(page, 'Limpar a cozinha')).toContainText('Fazemos juntos');
  await expect(row(page, 'Limpar a cozinha')).toContainText('0 de 2 partes');
  await page.getByRole('link', { name: 'Limpar a cozinha', exact: true }).click();
  const partes = page.getByRole('list', { name: 'Partes da tarefa' });
  const part = (title: string) => partes.getByRole('listitem').filter({ hasText: title });
  await part('Lavar a louça').getByRole('button', { name: 'Eu faço esta parte' }).click();
  await expect(part('Lavar a louça')).toContainText('Com você');
  await scan(page, 'tarefa conjunta com partes (360 px)');

  const url = page.url();
  await signInAs(page, BRUNO, url.slice(url.indexOf('/#')));
  await expect(part('Lavar a louça')).toContainText('Com Ana');
  await expect(part('Lavar a louça').getByRole('checkbox')).toBeDisabled();
  await part('Limpar o fogão').getByRole('button', { name: 'Eu faço esta parte' }).click();
  await expect(part('Limpar o fogão')).toContainText('Com você');
  // A caixa só muda depois que o servidor confirma.
  await part('Limpar o fogão').getByRole('checkbox').click();
  await expect(part('Limpar o fogão').getByRole('checkbox')).toBeChecked();
  await expect(part('Limpar o fogão')).toContainText('feita por você');
  await expect(page.getByRole('region', { name: 'Situação' })).toContainText('A fazer');

  // Ainda há uma parte aberta: concluir a tarefa pede confirmação, e voltar não muda nada.
  await page.getByRole('button', { name: 'Concluir tarefa' }).click();
  const dialog = page.getByRole('alertdialog');
  await expect(dialog).toContainText('Ainda há 1 parte aberta');
  await dialog.getByRole('button', { name: 'Voltar' }).click();
  await expect(page.getByRole('region', { name: 'Situação' })).toContainText('A fazer');

  await signInAs(page, ANA, url.slice(url.indexOf('/#')));
  await part('Lavar a louça').getByRole('checkbox').click();
  await expect(page.getByText('2 de 2 partes concluídas', { exact: false })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Situação' })).toContainText('A fazer');
  await page.getByRole('button', { name: 'Concluir tarefa' }).click();
  await expect(page.getByRole('region', { name: 'Situação' })).toContainText('Concluída');
});

test('quem administra remove a outra pessoa: o que estava com ela volta para dividir e ela perde o acesso', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await houseOfAnaAndBruno(page);
  await page.getByLabel('Nova tarefa da casa').fill('Consertar a torneira');
  await page.getByRole('radio', { name: 'Eu faço' }).check();
  await page.getByRole('button', { name: 'Adicionar tarefa' }).click();
  await expect(row(page, 'Consertar a torneira')).toContainText('Com você');
  await expect(page.getByRole('button', { name: 'Remover da casa' })).toHaveCount(0);

  await signInAs(page, ANA);
  const pessoas = page.getByRole('region', { name: /Pessoas$/ });
  await pessoas.getByRole('button', { name: 'Remover da casa' }).click();
  const dialog = page.getByRole('alertdialog');
  await expect(dialog).toContainText('Para voltar, ela precisa de um novo convite.');
  await scan(page, 'confirmação de remoção (360 px)');
  await dialog.getByRole('button', { name: 'Remover da casa' }).click();
  await expect(page.getByText('Bruno não participa mais da casa.')).toBeVisible();
  await expect(pessoas).not.toContainText('Bruno');
  await expect(row(page, 'Consertar a torneira')).toContainText('Para dividir');

  await signInAs(page, BRUNO);
  await expect(page.getByRole('heading', { name: 'Criar Nossa casa' })).toBeVisible();
  await expect(page.getByRole('main')).not.toContainText('Consertar a torneira');
});

test('edição concorrente mantém o texto e avisa em vez de sobrescrever', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await houseOfAnaAndBruno(page);
  await page.getByLabel('Nova tarefa da casa').fill('Limpar a geladeira');
  await page.getByRole('button', { name: 'Adicionar tarefa' }).click();
  await page.getByRole('link', { name: 'Limpar a geladeira' }).click();
  await expect(page.getByRole('heading', { name: 'Limpar a geladeira', level: 1 })).toBeVisible();

  // Outra aba (Ana, mesmo "servidor") muda a tarefa enquanto Bruno edita a pista.
  const url = page.url();
  await page.getByLabel('Pista para a casa').fill('Usar o pano azul');
  const other = await page.context().newPage();
  await other.goto(url);
  await other.evaluate((u) => localStorage.setItem('clareia-memory:session', JSON.stringify(u)), ANA);
  await other.reload();
  await other.getByLabel('Título').fill('Limpar a geladeira e o freezer');
  await other.getByRole('button', { name: 'Salvar detalhes' }).click();
  await expect(other.getByText('Alterações salvas.')).toBeVisible();
  await other.close();

  await page.evaluate((u) => localStorage.setItem('clareia-memory:session', JSON.stringify(u)), BRUNO);
  await page.getByRole('button', { name: 'Salvar detalhes' }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'A tarefa mudou enquanto você editava' })).toContainText(
    'Seu texto foi mantido para tentar novamente.',
  );
  await expect(page.getByLabel('Pista para a casa')).toHaveValue('Usar o pano azul');
  await expect(page.getByRole('heading', { name: 'Limpar a geladeira e o freezer', level: 1 })).toBeVisible();
});
