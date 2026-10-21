import initSqlJs from 'sql.js';
import path from 'path';
import fs from 'fs';

let db: any = null;
const DB_PATH = path.join(process.cwd(), process.env.DB_NAME || 'database.sqlite');

function saveDb() {
    if (!db) return;
    const data = db.export();
    fs.writeFileSync(DB_PATH, Buffer.from(data));
}

function executeQuery(sql: string, params: any[]) {
    if (!db) throw new Error("Database not initialized");

    const boundParams = params.map(p => {
        if (p instanceof Date) return p.toISOString();
        if (typeof p === 'boolean') return p ? 1 : 0;
        if (p !== null && typeof p === 'object') return JSON.stringify(p);
        return p;
    });

    try {
        if (sql.trim().toUpperCase().startsWith('SELECT')) {
            const stmt = db.prepare(sql);
            stmt.bind(boundParams);
            const rows = [];
            while(stmt.step()) {
              rows.push(stmt.getAsObject());
            }
            stmt.free();
            return [rows]; // mimicking mysql2 [rows, fields]
        } else {
            db.run(sql, boundParams);
            
            // Get last insert id
            let insertId = null;
            try {
                const res = db.exec("SELECT last_insert_rowid() as id");
                if (res.length > 0 && res[0].values.length > 0) {
                    insertId = res[0].values[0][0];
                }
            } catch(e) {}

            saveDb(); // Save memory db to disk
            return [{
                affectedRows: 1, 
                insertId: insertId
            }];
        }
    } catch (e: any) {
        console.error("SQL Error:", e.message);
        console.error("Query:", sql, boundParams);
        throw e;
    }
}

const pool = {
  query: async (sql: string, params: any[] = []) => {
    return executeQuery(sql, params);
  },
  getConnection: async () => {
    let inTransaction = false;
    return {
      query: async (sql: string, params: any[] = []) => {
        const boundParams = params.map(p => {
          if (p instanceof Date) return p.toISOString();
          if (typeof p === 'boolean') return p ? 1 : 0;
          if (p !== null && typeof p === 'object') return JSON.stringify(p);
          return p;
        });
        
        if (sql.trim().toUpperCase().startsWith('SELECT')) {
            const stmt = db.prepare(sql);
            stmt.bind(boundParams);
            const rows = [];
            while(stmt.step()) {
              rows.push(stmt.getAsObject());
            }
            stmt.free();
            return [rows];
        } else {
            db.run(sql, boundParams);
            
            let insertId = null;
            try {
                const res = db.exec("SELECT last_insert_rowid() as id");
                if (res.length > 0 && res[0].values.length > 0) {
                    insertId = res[0].values[0][0];
                }
            } catch(e) {}

            if (!inTransaction) saveDb();
            
            return [{
                affectedRows: 1, 
                insertId: insertId
            }];
        }
      },
      beginTransaction: async () => { 
        inTransaction = true; 
        try { db.run('BEGIN'); } catch(e) {}
      },
      commit: async () => { 
        try {
          db.run('COMMIT'); 
        } catch (e: any) {
          // Ignore
        }
        inTransaction = false;
        saveDb(); 
      },
      rollback: async () => { 
        try {
          db.run('ROLLBACK');
        } catch(e: any) {
          // Ignore
        }
        inTransaction = false;
      },
      release: () => {} // No-op
    };
  }
};

export async function initDb() {
  try {
    // Find sql-wasm.wasm
    let wasmPath;
    if (typeof __dirname !== 'undefined' && __dirname.includes('snapshot')) {
        wasmPath = path.join(path.dirname(process.execPath), 'sql-wasm.wasm');
    } else {
        wasmPath = path.join(process.cwd(), 'node_modules', 'sql.js', 'dist', 'sql-wasm.wasm');
    }

    let wasmBinary;
    try {
        wasmBinary = fs.readFileSync(wasmPath);
    } catch (e) {
        console.error("Failed to read sql-wasm.wasm from", wasmPath);
        throw e;
    }

    const SQL = await initSqlJs({ Math, wasmBinary });

    if (fs.existsSync(DB_PATH)) {
        const filebuffer = fs.readFileSync(DB_PATH);
        db = new SQL.Database(filebuffer);
    } else {
        db = new SQL.Database();
    }

    db.exec(`
      CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY,
        email TEXT UNIQUE NOT NULL,
        password TEXT NOT NULL,
        nickname TEXT,
        partnerId TEXT,
        recoveryKey TEXT DEFAULT NULL,
        createdAt DATETIME DEFAULT CURRENT_TIMESTAMP,
        updatedAt DATETIME DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (partnerId) REFERENCES users(id) ON DELETE SET NULL
      );

      CREATE TABLE IF NOT EXISTS wishes (
        id TEXT PRIMARY KEY,
        creatorId TEXT NOT NULL,
        title TEXT NOT NULL,
        description TEXT,
        category TEXT,
        priority TEXT,
        tags TEXT,
        estimatedTime INTEGER DEFAULT 0,
        estimatedCost REAL DEFAULT 0,
        status TEXT DEFAULT 'pending',
        createdAt DATETIME DEFAULT CURRENT_TIMESTAMP,
        updatedAt DATETIME DEFAULT CURRENT_TIMESTAMP,
        actualTime INTEGER DEFAULT NULL,
        actualCost REAL DEFAULT NULL,
        FOREIGN KEY (creatorId) REFERENCES users(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS fulfillment_logs (
        id TEXT PRIMARY KEY,
        wishId TEXT NOT NULL,
        authorId TEXT NOT NULL,
        type TEXT NOT NULL,
        content TEXT NOT NULL,
        isPublic INTEGER DEFAULT 0,
        showInMemories INTEGER DEFAULT 1,
        createdAt DATETIME DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (wishId) REFERENCES wishes(id) ON DELETE CASCADE,
        FOREIGN KEY (authorId) REFERENCES users(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS secrets (
        id TEXT PRIMARY KEY,
        authorId TEXT NOT NULL,
        targetId TEXT NOT NULL,
        type TEXT NOT NULL,
        content TEXT NOT NULL,
        requirementTime INTEGER NOT NULL DEFAULT 0,
        createdAt DATETIME DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (authorId) REFERENCES users(id) ON DELETE CASCADE,
        FOREIGN KEY (targetId) REFERENCES users(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS password_reset_requests (
        id TEXT PRIMARY KEY,
        userId TEXT NOT NULL,
        partnerId TEXT NOT NULL,
        code TEXT,
        status TEXT DEFAULT 'pending',
        expiresAt DATETIME NULL,
        createdAt DATETIME DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (userId) REFERENCES users(id) ON DELETE CASCADE,
        FOREIGN KEY (partnerId) REFERENCES users(id) ON DELETE CASCADE
      );
    `);

    try {
      db.exec(`ALTER TABLE users ADD COLUMN recoveryKey TEXT DEFAULT NULL`);
    } catch (e) {}

    console.log('SQLite database initialized successfully.');
  } catch (error) {
    console.error('Failed to initialize database:', error);
  }
}

export default pool;
