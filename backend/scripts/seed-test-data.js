/**
 * Seed script — dados fictícios para teste
 *
 * Usuários criados:
 *   Ana Lima     | ana@criativaeduca.com.br   | Autoria@2026  (coordenadora / dona do projeto)
 *   Bruno Mendes | bruno@criativaeduca.com.br | Autoria@2026  (autor)
 *   Carla Souza  | carla@criativaeduca.com.br | Autoria@2026  (autora)
 *
 * Uso: node scripts/seed-test-data.js
 */

require('dotenv').config();
const { Pool } = require('pg');
const bcrypt = require('bcrypt');

const pool = new Pool({ connectionString: process.env.DATABASE_URL });

async function seed() {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    // ── 1. Usuários ──────────────────────────────────────────────────────
    const SENHA = await bcrypt.hash('Autoria@2026', 10);

    const { rows: [ana] } = await client.query(`
      INSERT INTO users (name, email, password_hash)
      VALUES ('Ana Lima', 'ana@criativaeduca.com.br', $1)
      ON CONFLICT (email) DO UPDATE SET name = EXCLUDED.name
      RETURNING id, name, email
    `, [SENHA]);

    const { rows: [bruno] } = await client.query(`
      INSERT INTO users (name, email, password_hash)
      VALUES ('Bruno Mendes', 'bruno@criativaeduca.com.br', $1)
      ON CONFLICT (email) DO UPDATE SET name = EXCLUDED.name
      RETURNING id, name, email
    `, [SENHA]);

    const { rows: [carla] } = await client.query(`
      INSERT INTO users (name, email, password_hash)
      VALUES ('Carla Souza', 'carla@criativaeduca.com.br', $1)
      ON CONFLICT (email) DO UPDATE SET name = EXCLUDED.name
      RETURNING id, name, email
    `, [SENHA]);

    console.log('✔ Usuários:');
    console.log(`  ${ana.name.padEnd(16)} ${ana.email}`);
    console.log(`  ${bruno.name.padEnd(16)} ${bruno.email}`);
    console.log(`  ${carla.name.padEnd(16)} ${carla.email}`);

    // ── 2. Projeto ───────────────────────────────────────────────────────
    const pageFormat = {
      width_cm: 20.5, height_cm: 27.5,
      margin_top_cm: 3, margin_bottom_cm: 3, margin_side_cm: 2
    };

    const chapters = [
      { name: 'cap1', title: 'Povos Originários' },
      { name: 'cap2', title: 'A Terra e seus Biomas' },
      { name: 'cap3', title: 'Chegada dos Europeus' },
      { name: 'cap4', title: 'Regiões do Brasil' },
    ];

    const styles = {
      'titulo-principal': { font: 'Space Grotesk', size: 22, weight: '700', letterSpacing: 0, lineHeight: 1.2, color: '#1a237e' },
      'subtitulo':        { font: 'Space Grotesk', size: 16, weight: '600', letterSpacing: 0, lineHeight: 1.3, color: '#283593' },
      'texto-base':       { font: 'Inter',         size: 11, weight: '400', letterSpacing: 0, lineHeight: 1.6, color: '#212121' },
    };

    const { rows: [proj] } = await client.query(`
      INSERT INTO projects
        (user_id, name, disciplines, school_years, page_format, chapters, boxes, styles, pages)
      VALUES ($1, $2, $3, $4, $5::jsonb, $6::jsonb, $7::jsonb, $8::jsonb, '[]'::jsonb)
      RETURNING id, name
    `, [
      ana.id,
      'Explorando o Brasil — Ensino Fundamental I',
      ['Historia', 'Geografia'],   // text[]
      ['3ano', '4ano'],            // text[]
      JSON.stringify(pageFormat),
      JSON.stringify(chapters),
      JSON.stringify([]),
      JSON.stringify(styles),
    ]);

    console.log(`\n✔ Projeto: "${proj.name}"`);
    console.log(`  ID: ${proj.id}`);

    // ── 3. Autores do projeto ────────────────────────────────────────────
    await client.query(`
      INSERT INTO project_authors (project_id, user_id, role)
      VALUES ($1, $2, 'Autor'), ($1, $3, 'Autora')
      ON CONFLICT (project_id, user_id) DO NOTHING
    `, [proj.id, bruno.id, carla.id]);

    console.log('\n✔ Autores vinculados ao projeto');

    // ── 4. Atribuições (cenários variados para testar a UI) ──────────────
    //
    //  Bruno: cap1 ATRASADO (in_progress) + cap3 FUTURO (pending)
    //  Carla: cap2 URGENTE  (in_progress) + cap4 ENTREGUE (delivered)
    //
    //  Hoje = 2026-04-21

    const assignments = [
      // Bruno — cap1 em atraso
      {
        userId: bruno.id, schoolYear: '3ano',
        chapter: 'cap1 — Povos Originários',
        dueDate: '2026-04-10',   // PASSADO → overdue
        status: 'in_progress',
        notes: 'Incluir linha do tempo dos povos Tupi-Guarani e Kayapó.',
      },
      // Bruno — cap3 dentro do prazo
      {
        userId: bruno.id, schoolYear: '3ano',
        chapter: 'cap3 — Chegada dos Europeus',
        dueDate: '2026-05-20',
        status: 'pending',
        notes: 'Destacar o período das Grandes Navegações e o Tratado de Tordesilhas.',
      },
      // Carla — cap2 urgente (2 dias)
      {
        userId: carla.id, schoolYear: '3ano',
        chapter: 'cap2 — A Terra e seus Biomas',
        dueDate: '2026-04-23',   // 2 dias → urgent
        status: 'in_progress',
        notes: 'Cobrir Amazônia, Cerrado, Caatinga, Mata Atlântica e Pantanal.',
      },
      // Carla — cap4 entregue
      {
        userId: carla.id, schoolYear: '4ano',
        chapter: 'cap4 — Regiões do Brasil',
        dueDate: '2026-04-08',   // já passou, mas entregue
        status: 'delivered',
        notes: 'As cinco regiões: características culturais e econômicas.',
      },
    ];

    for (const a of assignments) {
      await client.query(`
        INSERT INTO author_assignments
          (project_id, user_id, school_year, chapter, due_date, notes, status)
        VALUES ($1, $2, $3, $4, $5, $6, $7)
        ON CONFLICT DO NOTHING
      `, [proj.id, a.userId, a.schoolYear, a.chapter, a.dueDate, a.notes, a.status]);
    }

    console.log('\n✔ Atribuições criadas:');
    console.log('  Bruno  → cap1 (ATRASADO / em andamento) · cap3 (pendente)');
    console.log('  Carla  → cap2 (URGENTE  / em andamento) · cap4 (entregue)');

    await client.query('COMMIT');

    console.log('\n──────────────────────────────────────────────────');
    console.log('Credenciais de acesso (todos com mesma senha):');
    console.log('  Email                          Senha         Perfil');
    console.log('  ana@criativaeduca.com.br       Autoria@2026  Coordenadora (admin)');
    console.log('  bruno@criativaeduca.com.br     Autoria@2026  Autor');
    console.log('  carla@criativaeduca.com.br     Autoria@2026  Autora');
    console.log('──────────────────────────────────────────────────\n');

  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
    await pool.end();
  }
}

seed().catch(err => { console.error('✗ Erro:', err.message); process.exit(1); });
