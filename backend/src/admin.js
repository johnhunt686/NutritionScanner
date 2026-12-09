import { randomUUID } from 'node:crypto';
import { mkdir, readFile, unlink } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import multer from 'multer';

const currentDirectory = path.dirname(fileURLToPath(import.meta.url));
const uploadDirectory = process.env.RESEARCH_UPLOAD_DIR ?? '/data/research';
const supportedExtensions = new Set(['.pdf', '.txt', '.md', '.markdown']);

function badRequest(message, statusCode = 400) {
  const error = new Error(message);
  error.statusCode = statusCode;
  return error;
}

function parseIds(value, fieldName) {
  if (!Array.isArray(value)) {
    throw badRequest(`${fieldName} must be an array.`);
  }

  const ids = [...new Set(value.map(Number))];
  if (ids.some((id) => !Number.isSafeInteger(id) || id < 1)) {
    throw badRequest(`${fieldName} contains an invalid ID.`);
  }

  return ids;
}

function parseRecordId(value, recordName) {
  const id = Number(value);
  if (!Number.isSafeInteger(id) || id < 1) throw badRequest(`Invalid ${recordName} ID.`);
  return id;
}

async function ensureIngredientExists(pool, ingredientId) {
  const result = await pool.query('SELECT id FROM ingredients WHERE id = $1', [ingredientId]);
  if (!result.rowCount) throw badRequest('Ingredient not found.', 404);
}

function parseIngredientIds(value) {
  let ids;
  try {
    ids = JSON.parse(value || '[]');
  } catch {
    throw badRequest('Ingredient links are invalid.');
  }

  return parseIds(ids, 'Ingredient links');
}

function validateHttpUrl(value) {
  if (!value) return null;

  try {
    const url = new URL(value);
    if (!['http:', 'https:'].includes(url.protocol)) throw new Error();
    return url.toString();
  } catch {
    throw badRequest('Enter a valid HTTP or HTTPS research link.');
  }
}

const upload = multer({
  storage: multer.diskStorage({
    destination: (_request, _file, callback) => callback(null, uploadDirectory),
    filename: (_request, file, callback) => {
      callback(null, `${randomUUID()}${path.extname(file.originalname).toLowerCase()}`);
    },
  }),
  limits: { fileSize: 25 * 1024 * 1024 },
  fileFilter: (_request, file, callback) => {
    const extension = path.extname(file.originalname).toLowerCase();
    if (!supportedExtensions.has(extension)) {
      callback(badRequest('Upload a PDF, TXT, or Markdown file.'));
      return;
    }
    callback(null, true);
  },
});

export async function startAdminServer(pool) {
  await mkdir(uploadDirectory, { recursive: true });

  const admin = express();
  admin.use(express.json({ limit: '1mb' }));
  admin.get('/', (_request, response) => {
    response.sendFile(path.resolve(currentDirectory, '../public/admin.html'));
  });
  admin.use(express.static(path.resolve(currentDirectory, '../public')));

  admin.get('/api/catalog', async (_request, response) => {
    const [ingredients, tags, research, descriptions, determinations] = await Promise.all([
      pool.query(`
        SELECT i.id, i.formal_name, i.common_name,
          COALESCE(array_agg(it.tag_id ORDER BY it.tag_id)
            FILTER (WHERE it.tag_id IS NOT NULL), '{}') AS tag_ids,
          COALESCE(array_agg(t.name ORDER BY t.name)
            FILTER (WHERE t.id IS NOT NULL), '{}') AS tag_names
        FROM ingredients i
        LEFT JOIN ingredient_tags it ON it.ingredient_id = i.id
        LEFT JOIN tags t ON t.id = it.tag_id
        GROUP BY i.id
        ORDER BY i.formal_name
      `),
      pool.query(`
        SELECT t.id, t.name, t.color, COUNT(it.ingredient_id)::int AS ingredient_count,
          COALESCE(array_agg(it.ingredient_id ORDER BY it.ingredient_id)
            FILTER (WHERE it.ingredient_id IS NOT NULL), '{}') AS ingredient_ids,
          COALESCE(array_agg(i.formal_name ORDER BY i.formal_name)
            FILTER (WHERE i.id IS NOT NULL), '{}') AS ingredient_names
        FROM tags t
        LEFT JOIN ingredient_tags it ON it.tag_id = t.id
        LEFT JOIN ingredients i ON i.id = it.ingredient_id
        GROUP BY t.id
        ORDER BY t.name
      `),
      pool.query(`
        SELECT
          r.id,
          r.summary,
          r.link,
          r.document->>'type' AS document_type,
          r.document->>'name' AS document_name,
          r.document->>'storageKey' AS storage_key,
          COALESCE(array_agg(ir.ingredient_id ORDER BY ir.ingredient_id)
            FILTER (WHERE ir.ingredient_id IS NOT NULL), '{}') AS ingredient_ids,
          COALESCE(array_agg(i.formal_name ORDER BY i.formal_name)
            FILTER (WHERE i.id IS NOT NULL), '{}') AS ingredient_names
        FROM research r
        LEFT JOIN ingredient_research ir ON ir.research_id = r.id
        LEFT JOIN ingredients i ON i.id = ir.ingredient_id
        GROUP BY r.id
        ORDER BY r.id DESC
      `),
      pool.query(`
        SELECT d.id, d.ingredient_id, d.description_short, d.description_long,
          i.formal_name AS ingredient_name
        FROM descriptions d
        JOIN ingredients i ON i.id = d.ingredient_id
        ORDER BY i.formal_name, d.id DESC
      `),
      pool.query(`
        SELECT d.id, d.ingredient_id, d.confidence, d.text,
          i.formal_name AS ingredient_name
        FROM determinations d
        JOIN ingredients i ON i.id = d.ingredient_id
        ORDER BY i.formal_name, d.id DESC
      `),
    ]);

    response.json({
      ingredients: ingredients.rows,
      tags: tags.rows,
      research: research.rows,
      descriptions: descriptions.rows,
      determinations: determinations.rows,
    });
  });

  admin.post('/api/tags', async (request, response) => {
    const name = String(request.body.name ?? '').trim();
    const color = request.body.color || null;
    const ingredientIds = parseIds(request.body.ingredientIds ?? [], 'Ingredients');
    if (!name || name.length > 80) throw badRequest('Tag name is required (80 characters max).');
    if (color !== null && !/^#[0-9a-f]{6}$/i.test(color)) {
      throw badRequest('Choose a valid tag color.');
    }

    if (ingredientIds.length) {
      const { rowCount } = await pool.query(
        'SELECT id FROM ingredients WHERE id = ANY($1::int[])',
        [ingredientIds],
      );
      if (rowCount !== ingredientIds.length) {
        throw badRequest('One or more selected ingredients no longer exist.');
      }
    }

    const existing = await pool.query(
      'SELECT id, name, color FROM tags WHERE lower(name) = lower($1) LIMIT 1',
      [name],
    );
    if (existing.rowCount) {
      for (const ingredientId of ingredientIds) {
        await pool.query(
          `INSERT INTO ingredient_tags (ingredient_id, tag_id) VALUES ($1, $2)
           ON CONFLICT (ingredient_id, tag_id) DO NOTHING`,
          [ingredientId, existing.rows[0].id],
        );
      }
      response.json({
        tag: existing.rows[0],
        created: false,
        linkedIngredients: ingredientIds.length,
      });
      return;
    }

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const result = await client.query(
        'INSERT INTO tags (name, color) VALUES ($1, $2) RETURNING id, name, color',
        [name, color],
      );
      for (const ingredientId of ingredientIds) {
        await client.query('INSERT INTO ingredient_tags (ingredient_id, tag_id) VALUES ($1, $2)', [
          ingredientId,
          result.rows[0].id,
        ]);
      }
      await client.query('COMMIT');
      response.status(201).json({
        tag: result.rows[0],
        created: true,
        linkedIngredients: ingredientIds.length,
      });
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      throw error;
    } finally {
      client.release();
    }
  });

  admin.put('/api/tags/:id', async (request, response) => {
    const id = parseRecordId(request.params.id, 'tag');
    const name = String(request.body.name ?? '').trim();
    const color = request.body.color || null;
    const ingredientIds = parseIds(request.body.ingredientIds ?? [], 'Ingredients');
    if (!name || name.length > 80) throw badRequest('Tag name is required (80 characters max).');
    if (color !== null && !/^#[0-9a-f]{6}$/i.test(color)) {
      throw badRequest('Choose a valid tag color.');
    }

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const duplicate = await client.query(
        'SELECT id FROM tags WHERE lower(name) = lower($1) AND id <> $2 LIMIT 1',
        [name, id],
      );
      if (duplicate.rowCount) throw badRequest('Another tag already uses that name.');
      const { rowCount } = await client.query(
        'SELECT id FROM ingredients WHERE id = ANY($1::int[])',
        [ingredientIds],
      );
      if (rowCount !== ingredientIds.length) {
        throw badRequest('One or more selected ingredients no longer exist.');
      }
      const updated = await client.query(
        'UPDATE tags SET name = $1, color = $2 WHERE id = $3 RETURNING id, name, color',
        [name, color, id],
      );
      if (!updated.rowCount) throw badRequest('Tag not found.', 404);
      await client.query('DELETE FROM ingredient_tags WHERE tag_id = $1', [id]);
      for (const ingredientId of ingredientIds) {
        await client.query('INSERT INTO ingredient_tags (ingredient_id, tag_id) VALUES ($1, $2)', [
          ingredientId,
          id,
        ]);
      }
      await client.query('COMMIT');
      response.json({ tag: updated.rows[0] });
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      throw error;
    } finally {
      client.release();
    }
  });

  admin.delete('/api/tags/:id', async (request, response) => {
    const id = parseRecordId(request.params.id, 'tag');
    const result = await pool.query('DELETE FROM tags WHERE id = $1 RETURNING id, name', [id]);
    if (!result.rowCount) throw badRequest('Tag not found.', 404);
    response.json({ deleted: result.rows[0] });
  });

  admin.post('/api/ingredients', async (request, response) => {
    const formalName = String(request.body.formalName ?? '').trim();
    const commonName = String(request.body.commonName ?? '').trim() || null;
    const tagIds = parseIds(request.body.tagIds ?? [], 'Tags');
    if (!formalName || formalName.length > 250) {
      throw badRequest('Formal name is required (250 characters max).');
    }

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      if (tagIds.length) {
        const { rowCount } = await client.query('SELECT id FROM tags WHERE id = ANY($1::int[])', [
          tagIds,
        ]);
        if (rowCount !== tagIds.length)
          throw badRequest('One or more selected tags no longer exist.');
      }

      const inserted = await client.query(
        `INSERT INTO ingredients (formal_name, common_name)
         VALUES ($1, $2)
         RETURNING id, formal_name, common_name`,
        [formalName, commonName],
      );
      const ingredient = inserted.rows[0];

      for (const tagId of tagIds) {
        await client.query('INSERT INTO ingredient_tags (ingredient_id, tag_id) VALUES ($1, $2)', [
          ingredient.id,
          tagId,
        ]);
      }

      await client.query('COMMIT');
      response.status(201).json({ ingredient });
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      throw error;
    } finally {
      client.release();
    }
  });

  admin.put('/api/ingredients/:id', async (request, response) => {
    const id = parseRecordId(request.params.id, 'ingredient');
    const formalName = String(request.body.formalName ?? '').trim();
    const commonName = String(request.body.commonName ?? '').trim() || null;
    const tagIds = parseIds(request.body.tagIds ?? [], 'Tags');
    if (!formalName || formalName.length > 250) {
      throw badRequest('Formal name is required (250 characters max).');
    }

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const { rowCount } = await client.query('SELECT id FROM tags WHERE id = ANY($1::int[])', [
        tagIds,
      ]);
      if (rowCount !== tagIds.length)
        throw badRequest('One or more selected tags no longer exist.');
      const updated = await client.query(
        `UPDATE ingredients SET formal_name = $1, common_name = $2
         WHERE id = $3 RETURNING id, formal_name, common_name`,
        [formalName, commonName, id],
      );
      if (!updated.rowCount) throw badRequest('Ingredient not found.', 404);
      await client.query('DELETE FROM ingredient_tags WHERE ingredient_id = $1', [id]);
      for (const tagId of tagIds) {
        await client.query('INSERT INTO ingredient_tags (ingredient_id, tag_id) VALUES ($1, $2)', [
          id,
          tagId,
        ]);
      }
      await client.query('COMMIT');
      response.json({ ingredient: updated.rows[0] });
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      throw error;
    } finally {
      client.release();
    }
  });

  admin.delete('/api/ingredients/:id', async (request, response) => {
    const id = parseRecordId(request.params.id, 'ingredient');
    const result = await pool.query(
      'DELETE FROM ingredients WHERE id = $1 RETURNING id, formal_name',
      [id],
    );
    if (!result.rowCount) throw badRequest('Ingredient not found.', 404);
    response.json({ deleted: result.rows[0] });
  });

  admin.post('/api/descriptions', async (request, response) => {
    const ingredientId = parseRecordId(request.body.ingredientId, 'ingredient');
    const descriptionShort = String(request.body.descriptionShort ?? '').trim() || null;
    const descriptionLong = String(request.body.descriptionLong ?? '').trim() || null;
    await ensureIngredientExists(pool, ingredientId);
    if (!descriptionShort && !descriptionLong) {
      throw badRequest('Enter a short or long description.');
    }
    if (descriptionShort?.length > 1000 || descriptionLong?.length > 10000) {
      throw badRequest(
        'Short descriptions are limited to 1000 characters and long descriptions to 10000.',
      );
    }

    const result = await pool.query(
      `INSERT INTO descriptions (ingredient_id, description_short, description_long)
       VALUES ($1, $2, $3)
       RETURNING id, ingredient_id, description_short, description_long`,
      [ingredientId, descriptionShort, descriptionLong],
    );
    response.status(201).json({ description: result.rows[0] });
  });

  admin.put('/api/descriptions/:id', async (request, response) => {
    const id = parseRecordId(request.params.id, 'description');
    const ingredientId = parseRecordId(request.body.ingredientId, 'ingredient');
    const descriptionShort = String(request.body.descriptionShort ?? '').trim() || null;
    const descriptionLong = String(request.body.descriptionLong ?? '').trim() || null;
    await ensureIngredientExists(pool, ingredientId);
    if (!descriptionShort && !descriptionLong) {
      throw badRequest('Enter a short or long description.');
    }
    if (descriptionShort?.length > 1000 || descriptionLong?.length > 10000) {
      throw badRequest(
        'Short descriptions are limited to 1000 characters and long descriptions to 10000.',
      );
    }

    const result = await pool.query(
      `UPDATE descriptions
       SET ingredient_id = $1, description_short = $2, description_long = $3
       WHERE id = $4
       RETURNING id, ingredient_id, description_short, description_long`,
      [ingredientId, descriptionShort, descriptionLong, id],
    );
    if (!result.rowCount) throw badRequest('Description not found.', 404);
    response.json({ description: result.rows[0] });
  });

  admin.delete('/api/descriptions/:id', async (request, response) => {
    const id = parseRecordId(request.params.id, 'description');
    const result = await pool.query('DELETE FROM descriptions WHERE id = $1 RETURNING id', [id]);
    if (!result.rowCount) throw badRequest('Description not found.', 404);
    response.json({ deleted: result.rows[0] });
  });

  admin.post('/api/determinations', async (request, response) => {
    const ingredientId = parseRecordId(request.body.ingredientId, 'ingredient');
    const confidence = String(request.body.confidence ?? '').trim();
    const text = String(request.body.text ?? '').trim();
    await ensureIngredientExists(pool, ingredientId);
    if (!confidence || confidence.length > 100) {
      throw badRequest('Confidence is required (100 characters max).');
    }
    if (!text || text.length > 5000) {
      throw badRequest('Determination is required (5000 characters max).');
    }

    const result = await pool.query(
      `INSERT INTO determinations (ingredient_id, confidence, text)
       VALUES ($1, $2, $3)
       RETURNING id, ingredient_id, confidence, text`,
      [ingredientId, confidence, text],
    );
    response.status(201).json({ determination: result.rows[0] });
  });

  admin.put('/api/determinations/:id', async (request, response) => {
    const id = parseRecordId(request.params.id, 'determination');
    const ingredientId = parseRecordId(request.body.ingredientId, 'ingredient');
    const confidence = String(request.body.confidence ?? '').trim();
    const text = String(request.body.text ?? '').trim();
    await ensureIngredientExists(pool, ingredientId);
    if (!confidence || confidence.length > 100) {
      throw badRequest('Confidence is required (100 characters max).');
    }
    if (!text || text.length > 5000) {
      throw badRequest('Determination is required (5000 characters max).');
    }

    const result = await pool.query(
      `UPDATE determinations SET ingredient_id = $1, confidence = $2, text = $3
       WHERE id = $4 RETURNING id, ingredient_id, confidence, text`,
      [ingredientId, confidence, text, id],
    );
    if (!result.rowCount) throw badRequest('Determination not found.', 404);
    response.json({ determination: result.rows[0] });
  });

  admin.delete('/api/determinations/:id', async (request, response) => {
    const id = parseRecordId(request.params.id, 'determination');
    const result = await pool.query('DELETE FROM determinations WHERE id = $1 RETURNING id', [id]);
    if (!result.rowCount) throw badRequest('Determination not found.', 404);
    response.json({ deleted: result.rows[0] });
  });

  admin.post('/api/research', upload.single('document'), async (request, response) => {
    let client;
    let keepUploadedFile = false;

    try {
      const summary = String(request.body.summary ?? '').trim();
      const link = validateHttpUrl(String(request.body.link ?? '').trim());
      const ingredientIds = parseIngredientIds(request.body.ingredientIds);
      if (!summary || summary.length > 5000) {
        throw badRequest('Summary is required (5000 characters max).');
      }
      if (!link && !request.file) throw badRequest('Add a research link or upload a document.');

      let document = null;
      if (request.file) {
        const extension = path.extname(request.file.originalname).toLowerCase();
        if (extension === '.pdf') {
          document = {
            type: 'pdf',
            name: request.file.originalname,
            storageKey: request.file.filename,
            size: request.file.size,
          };
        } else {
          if (request.file.size > 1024 * 1024) {
            throw badRequest('Text and Markdown uploads are limited to 1 MB.', 413);
          }
          const content = await readFile(request.file.path, 'utf8');
          document = {
            type: extension === '.txt' ? 'text' : 'markdown',
            name: request.file.originalname,
            content,
          };
          await unlink(request.file.path);
        }
      }

      client = await pool.connect();
      await client.query('BEGIN');
      if (ingredientIds.length) {
        const { rowCount } = await client.query(
          'SELECT id FROM ingredients WHERE id = ANY($1::int[])',
          [ingredientIds],
        );
        if (rowCount !== ingredientIds.length) {
          throw badRequest('One or more selected ingredients no longer exist.');
        }
      }

      const inserted = await client.query(
        `INSERT INTO research (is_link, last_checked, link, document, summary)
         VALUES ($1, $2, $3, $4::jsonb, $5)
         RETURNING id, summary, link`,
        [Boolean(link), new Date().toISOString(), link, JSON.stringify(document), summary],
      );
      const researchId = inserted.rows[0].id;

      for (const ingredientId of ingredientIds) {
        await client.query(
          'INSERT INTO ingredient_research (ingredient_id, research_id) VALUES ($1, $2)',
          [ingredientId, researchId],
        );
      }

      await client.query('COMMIT');
      keepUploadedFile = Boolean(request.file && document?.type === 'pdf');
      response
        .status(201)
        .json({ research: inserted.rows[0], linkedIngredients: ingredientIds.length });
    } catch (error) {
      if (client) await client.query('ROLLBACK').catch(() => {});
      if (request.file && !keepUploadedFile) await unlink(request.file.path).catch(() => {});
      throw error;
    } finally {
      client?.release();
    }
  });

  admin.put('/api/research/:id', upload.single('document'), async (request, response) => {
    const id = parseRecordId(request.params.id, 'research');
    const summary = String(request.body.summary ?? '').trim();
    const link = validateHttpUrl(String(request.body.link ?? '').trim());
    const ingredientIds = parseIngredientIds(request.body.ingredientIds);
    if (!summary || summary.length > 5000) {
      throw badRequest('Summary is required (5000 characters max).');
    }

    let client;
    let keepUploadedFile = false;
    let removedUploadedFile = false;
    try {
      let document = null;
      if (request.file) {
        const extension = path.extname(request.file.originalname).toLowerCase();
        if (extension === '.pdf') {
          document = {
            type: 'pdf',
            name: request.file.originalname,
            storageKey: request.file.filename,
            size: request.file.size,
          };
        } else {
          if (request.file.size > 1024 * 1024) {
            throw badRequest('Text and Markdown uploads are limited to 1 MB.', 413);
          }
          const content = await readFile(request.file.path, 'utf8');
          document = {
            type: extension === '.txt' ? 'text' : 'markdown',
            name: request.file.originalname,
            content,
          };
          await unlink(request.file.path);
          removedUploadedFile = true;
        }
      }

      client = await pool.connect();
      await client.query('BEGIN');
      const existing = await client.query('SELECT document FROM research WHERE id = $1', [id]);
      if (!existing.rowCount) throw badRequest('Research not found.', 404);
      if (!link && !document && !existing.rows[0].document) {
        throw badRequest('Add a research link or upload a document.');
      }
      const { rowCount } = await client.query(
        'SELECT id FROM ingredients WHERE id = ANY($1::int[])',
        [ingredientIds],
      );
      if (rowCount !== ingredientIds.length) {
        throw badRequest('One or more selected ingredients no longer exist.');
      }
      const updated = await client.query(
        `UPDATE research SET is_link = $1, link = $2, summary = $3,
           document = COALESCE($4::jsonb, document)
         WHERE id = $5 RETURNING id, summary, link`,
        [Boolean(link), link, summary, document ? JSON.stringify(document) : null, id],
      );
      await client.query('DELETE FROM ingredient_research WHERE research_id = $1', [id]);
      for (const ingredientId of ingredientIds) {
        await client.query(
          'INSERT INTO ingredient_research (ingredient_id, research_id) VALUES ($1, $2)',
          [ingredientId, id],
        );
      }
      await client.query('COMMIT');
      keepUploadedFile = Boolean(request.file && document?.type === 'pdf');
      response.json({ research: updated.rows[0] });
    } catch (error) {
      if (client) await client.query('ROLLBACK').catch(() => {});
      if (request.file && !keepUploadedFile && !removedUploadedFile) {
        await unlink(request.file.path).catch((cleanupError) => console.error(cleanupError));
      }
      throw error;
    } finally {
      client?.release();
    }
  });

  admin.delete('/api/research/:id', async (request, response) => {
    const id = parseRecordId(request.params.id, 'research');
    const client = await pool.connect();
    let storageKey;
    let deleted;
    try {
      await client.query('BEGIN');
      const existing = await client.query('SELECT document FROM research WHERE id = $1', [id]);
      if (!existing.rowCount) throw badRequest('Research not found.', 404);
      storageKey = existing.rows[0].document?.storageKey;
      const result = await client.query(
        'DELETE FROM research WHERE id = $1 RETURNING id, summary',
        [id],
      );
      deleted = result.rows[0];
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      throw error;
    } finally {
      client.release();
    }

    if (storageKey && /^[0-9a-f-]{36}\.pdf$/i.test(storageKey)) {
      try {
        await unlink(path.join(uploadDirectory, storageKey));
      } catch (error) {
        if (error.code !== 'ENOENT') {
          console.error(error);
          throw badRequest('Research was removed, but its uploaded PDF could not be deleted.', 500);
        }
      }
    }
    response.json({ deleted });
  });

  admin.get('/api/files/:storageKey', (request, response, next) => {
    const { storageKey } = request.params;
    if (!/^[0-9a-f-]{36}\.pdf$/i.test(storageKey)) {
      response.sendStatus(404);
      return;
    }

    response.download(path.join(uploadDirectory, storageKey), (error) => {
      if (error && !response.headersSent) next(error);
    });
  });

  admin.use((error, _request, response) => {
    const statusCode = error.statusCode ?? (error instanceof multer.MulterError ? 413 : 500);
    if (statusCode >= 500) console.error(error);
    response.status(statusCode).json({ error: error.message || 'Admin request failed.' });
  });

  admin.listen(3001, '0.0.0.0', () => console.log('Local data admin on :3001'));
}
