import mysql from 'mysql2/promise';

const pool = mysql.createPool({
  host: process.env.DB_HOST || 'localhost',
  user: process.env.DB_USER || 'root',
  password: process.env.DB_PASSWORD || '',
  database: process.env.DB_NAME || 'ourwish_db',
  waitForConnections: true,
  connectionLimit: 10,
  queueLimit: 0
});

export async function initDb() {
  const initConnection = await mysql.createConnection({
    host: process.env.DB_HOST || 'localhost',
    user: process.env.DB_USER || 'root',
    password: process.env.DB_PASSWORD || ''
  });

  const dbName = process.env.DB_NAME || 'ourwish_db';
  await initConnection.query(`CREATE DATABASE IF NOT EXISTS \`${dbName}\``);
  await initConnection.end();

  const connection = await pool.getConnection();

  try {
    // Creating tables
    await connection.query(`
      CREATE TABLE IF NOT EXISTS users (
        id VARCHAR(255) PRIMARY KEY,
        email VARCHAR(255) UNIQUE NOT NULL,
        password VARCHAR(255) NOT NULL,
        nickname VARCHAR(255),
        partnerId VARCHAR(255),
        createdAt TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updatedAt TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        FOREIGN KEY (partnerId) REFERENCES users(id) ON DELETE SET NULL
      )
    `);

    await connection.query(`
      CREATE TABLE IF NOT EXISTS wishes (
        id VARCHAR(255) PRIMARY KEY,
        creatorId VARCHAR(255) NOT NULL,
        title VARCHAR(255) NOT NULL,
        description TEXT,
        category VARCHAR(255),
        priority VARCHAR(255),
        tags JSON,
        estimatedTime INT DEFAULT 0,
        estimatedCost INT DEFAULT 0,
        status ENUM('pending', 'in_progress', 'fulfilled') DEFAULT 'pending',
        createdAt TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updatedAt TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        FOREIGN KEY (creatorId) REFERENCES users(id) ON DELETE CASCADE
      )
    `);

    await connection.query(`
      CREATE TABLE IF NOT EXISTS fulfillment_logs (
        id VARCHAR(255) PRIMARY KEY,
        wishId VARCHAR(255) NOT NULL,
        authorId VARCHAR(255) NOT NULL,
        type ENUM('text', 'image', 'video') NOT NULL,
        content TEXT NOT NULL,
        isPublic BOOLEAN DEFAULT FALSE,
        showInMemories BOOLEAN DEFAULT TRUE,
        createdAt TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (wishId) REFERENCES wishes(id) ON DELETE CASCADE,
        FOREIGN KEY (authorId) REFERENCES users(id) ON DELETE CASCADE
      )
    `);

    await connection.query(`
      CREATE TABLE IF NOT EXISTS secrets (
        id VARCHAR(255) PRIMARY KEY,
        authorId VARCHAR(255) NOT NULL,
        targetId VARCHAR(255) NOT NULL,
        type ENUM('text', 'image', 'video') NOT NULL,
        content TEXT NOT NULL,
        requirementTime INT NOT NULL DEFAULT 0,
        createdAt TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (authorId) REFERENCES users(id) ON DELETE CASCADE,
        FOREIGN KEY (targetId) REFERENCES users(id) ON DELETE CASCADE
      )
    `);

    await connection.query(`
      CREATE TABLE IF NOT EXISTS password_reset_requests (
        id VARCHAR(255) PRIMARY KEY,
        userId VARCHAR(255) NOT NULL,
        partnerId VARCHAR(255) NOT NULL,
        code VARCHAR(255),
        status ENUM('pending', 'approved', 'used') DEFAULT 'pending',
        expiresAt TIMESTAMP NULL,
        createdAt TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (userId) REFERENCES users(id) ON DELETE CASCADE,
        FOREIGN KEY (partnerId) REFERENCES users(id) ON DELETE CASCADE
      )
    `);

    // Add columns if they don't exist
    try {
      await connection.query(`ALTER TABLE users ADD COLUMN recoveryKey VARCHAR(255) DEFAULT NULL`);
    } catch (e) {}
    try {
      await connection.query(`ALTER TABLE fulfillment_logs ADD COLUMN isPublic BOOLEAN DEFAULT FALSE`);
    } catch (e) {}
    try {
      await connection.query(`ALTER TABLE fulfillment_logs ADD COLUMN showInMemories BOOLEAN DEFAULT TRUE`);
    } catch (e) {}
    try {
      await connection.query(`ALTER TABLE wishes ADD COLUMN actualTime INT DEFAULT NULL`);
    } catch (e) {}
    try {
      await connection.query(`ALTER TABLE wishes ADD COLUMN actualCost DECIMAL(10, 2) DEFAULT NULL`);
    } catch (e) {}

    try {
      await connection.query(`ALTER TABLE wishes MODIFY COLUMN actualTime INT DEFAULT NULL`);
      await connection.query(`ALTER TABLE wishes MODIFY COLUMN actualCost DECIMAL(10, 2) DEFAULT NULL`);
      await connection.query(`UPDATE wishes SET actualTime = NULL WHERE actualTime = 0 AND status != 'fulfilled'`);
      await connection.query(`UPDATE wishes SET actualCost = NULL WHERE actualCost = 0.00 AND status != 'fulfilled'`);
    } catch(e) {
      console.error("Migration error:", e)
    }

    console.log('Database and tables initialized successfully.');
  } finally {
    connection.release();
  }
}

export default pool;
