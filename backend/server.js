const express = require('express');
const { createServer } = require('node:http');
const sqlite3 = require('sqlite3').verbose();
const { WebSocket, WebSocketServer } = require('ws');
const path = require('path');
const jwt = require('jsonwebtoken');
const bodyParser = require('body-parser');
const crypto = require('crypto');
const fs = require('fs');
const { accountInfo } = require('./js/accountinfo')
const { editAccount } = require('./js/editAccount');
const { addModerator, deleteModerator } = require('./js/addModerator');
const { addBanAccount, allBanAccount, deleteBanAccount } = require('./js/banAccount');
const { allBadges, addBadgesAccount, deleteBadgesAccount, deleteBadges } = require('./js/badges');
const { deleteMessages, deleteChatrooms } = require('./js/deleteChatrooms');
const { login , register} = require('./js/userManager');
const { ServerStatus } = require('./js/serverStatus');
const multer = require('multer');
const { port, host, frontendOrigin, jwtSecret: JWT_SECRET } = require('./runtime');

//聊天室管理数据库
const chatroomsDb = new sqlite3.Database('./Chatrooms.db');
chatroomsDb.serialize(() => {
  chatroomsDb.run("CREATE TABLE IF NOT EXISTS chatrooms (id INTEGER PRIMARY KEY, name TEXT UNIQUE, db_path TEXT, owner_id INTEGER, owner TEXT)");
});

//用户管理数据库
const user_db = new sqlite3.Database('./users.db');
user_db.serialize(() => {
  user_db.run("CREATE TABLE IF NOT EXISTS users (id INTEGER PRIMARY KEY, username TEXT, password TEXT, avatar TEXT,bio TEXT,birthday TEXT,gender TEXT,AboutMe TEXT, banner TEXT)");
});

const app = express();
app.use(express.static(path.join(__dirname, 'public')));
app.use(express.json());

const cors = require('cors');
app.use(cors({ origin: frontendOrigin || '*' }));
app.use('/api', (req, res, next) => {
  res.setHeader('Cache-Control', 'no-store');
  next();
});
app.use(bodyParser.json());


//获取所有聊天室
app.get('/api/all_chatrooms', (req, res) => {
  chatroomsDb.all("SELECT * FROM chatrooms", (err, rows) => {
    if (err) {
      res.status(500).json({ error: err.message });
      return;
    }
    res.json({ chatrooms: rows });
  });
});

// 获取当前聊天室的信息
app.get('/api/chatrooms', (req, res) => {
  const chatroom_id = req.query.chatroom_id;
  if (!chatroom_id) {
    return res.status(400).json({ error: 'Chatroom Id is required' });
  }
  chatroomsDb.get("SELECT * FROM chatrooms WHERE id = ?", [chatroom_id], (err, rows) => {
    if (err) {
      return res.status(500).json({ error: err.message });
    }
    if (!rows) {
      return res.status(404).json({ error: '找不到匹配的聊天室' });
    }
    res.json({ chatrooms: rows });
  });
});

//登录接口
app.post('/login', login);

// 注册接口
app.post('/register', register);

// 获取历史消息（1.历史消息）
app.get('/api/messages', (req, res) => {
  const chatroom_id = req.query.chatroom_id;
  if (!chatroom_id) {
    return res.status(400).json({ error: 'Chatroom Id is required' });
  }

  chatroomsDb.get("SELECT * FROM chatrooms WHERE id = ?", [chatroom_id], (err, row) => {
    if (err) {
      return res.status(500).json({ error: '查询聊天室信息失败' });
    }
    if (!row) {
      return res.status(404).json({ error: '找不到匹配的聊天室' });
    }
    const dbPath = row.db_path

    // 如果数据库文件不存在，返回错误
    if (!fs.existsSync(dbPath)) {
      return res.status(404).json({ error: 'Chatroom not found' });
    }

    const messages_db = new sqlite3.Database(dbPath);

    messages_db.all("SELECT * FROM messages", (err, rows) => {
      if (err) {
        res.status(500).json({ error: err.message });
        return;
      }
      res.json({ messages: rows });
    });
  });
});

//获取历史消息(2.聊天室徽章)
app.get('/api/chatroomBadges', (req, res) => {
  const chatroom_id = req.query.chatroom_id;
  if (!chatroom_id) {
    return res.status(400).json({ error: 'Chatroom Id is required' });
  }

  chatroomsDb.get("SELECT * FROM chatrooms WHERE id = ?", [chatroom_id], (err, row) => {
    if (err) {
      return res.status(500).json({ error: '查询聊天室信息失败' });
    }
    if (!row) {
      return res.status(404).json({ error: '找不到匹配的聊天室' });
    }
    const dbPath = row.db_path

    // 如果数据库文件不存在，返回错误
    if (!fs.existsSync(dbPath)) {
      return res.status(404).json({ error: 'Chatroom not found' });
    }

    const messages_db = new sqlite3.Database(dbPath);

    messages_db.all("SELECT * FROM badges", (err, rows) => {
      if (err) {
        res.status(500).json({ error: err.message });
        return;
      }
      res.json({ badges: rows });
    });
  });
});

// 创建 HTTP 服务器
const server = createServer(app);

// 创建 WebSocket 服务器
const wss = new WebSocketServer({ noServer: true, maxPayload: 64 * 1024 });

function requireUser(req, res, next) {
  try {
    req.user = jwt.verify((req.get('Authorization') || '').replace(/^Bearer /i, ''), JWT_SECRET);
  } catch {
    return res.status(401).json({ error: '请重新登录' });
  }
  next();
}

function query(database, operation, sql, params = []) {
  return new Promise((resolve, reject) => {
    database[operation](sql, params, function (err, result) {
      if (err) reject(err);
      else resolve(operation === 'run' ? this.changes : result);
    });
  });
}

function broadcast(message) {
  const payload = JSON.stringify(message);
  for (const client of wss.clients) {
    if (client.readyState === WebSocket.OPEN) client.send(payload);
  }
}

wss.on('connection', ws => {
  ws.on('error', error => console.error('WebSocket connection error:', error.message));
  ws.on('message', async data => {
    const reply = message => {
      if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ success: false, message }));
    };

    let request;
    try {
      request = JSON.parse(data);
      if (!request || typeof request.chatroom !== 'string' || !['send', 'recall'].includes(request.action)) {
        return reply('无效的聊天请求');
      }
    } catch {
      return reply('无效的聊天请求');
    }

    let user;
    try {
      user = jwt.verify(request.token, JWT_SECRET);
    } catch {
      return reply('请重新登录');
    }

    let messagesDb;
    try {
      const room = await query(chatroomsDb, 'get', 'SELECT db_path FROM chatrooms WHERE name = ?', [request.chatroom]);
      if (!room || !fs.existsSync(room.db_path)) return reply('找不到匹配的聊天室');

      messagesDb = new sqlite3.Database(room.db_path, sqlite3.OPEN_READWRITE);
      const { userId: Id, username: name, user_avatar: avatar } = user;
      if (request.action === 'recall') {
        const changed = await query(
          messagesDb,
          'run',
          'UPDATE messages SET message = ?, type = 1 WHERE id = ? AND name_id = ?',
          ['原消息已撤回', request.message_id, Id]
        );
        if (!changed) return reply('只能撤回自己的消息');
        broadcast({ action: 'messageRevoked', success: true, message: '消息已撤回' });
        return;
      }

      const { message, currentTime, message_type, message_isReply, message_Reply } = request;
      if (typeof message !== 'string' || !message.trim() || ![1, 2, 3, 4, 5].includes(message_type)) {
        return reply('无效的消息');
      }
      const banned = await query(messagesDb, 'get', 'SELECT id FROM ban WHERE id = ?', [Id]);
      if (banned) return reply('你已被禁言');

      const badgeRow = await query(messagesDb, 'get', 'SELECT * FROM badges');
      const badges = Object.entries(badgeRow || {}).filter(([, value]) => {
        try {
          const ids = JSON.parse(value);
          return Array.isArray(ids) && ids.includes(String(Id));
        } catch {
          return false;
        }
      }).map(([badge]) => badge);
      await query(
        messagesDb,
        'run',
        'INSERT INTO messages (name, name_id, message, avatar_url, date, badges, type, isReply, reply) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
        [name, Id, message, avatar, currentTime, JSON.stringify(badges), message_type, message_isReply, message_Reply]
      );
      broadcast({ action: 'newMessage', name, Id, message, avatar, currentTime, badges, message_type, message_isReply, message_Reply });
    } catch (error) {
      console.error('WebSocket request failed:', error.message);
      reply('聊天请求失败，请重试');
    } finally {
      messagesDb?.close();
    }
  });
});

// 修改聊天室信息(1.基本信息）
app.post('/api/mod', (req, res) => {
  const token = req.headers.authorization?.split(' ')[1];
  const { chatroom_id, chatroom_previous, owner_previous, chatroom_modified, owner_modified } = req.body;
  if (!token) {
    return res.status(401).json({ success: false, message: 'Token is required' });
  }


  jwt.verify(token, JWT_SECRET, (err, decoded) => {
    if (err) {
      return res.status(401).json({ success: false, message: 'Token is invalid' });
    }
    const userId = decoded.userId;

    chatroomsDb.get("SELECT * FROM chatrooms WHERE id = ?", [chatroom_id], (err, row) => {
      if (err) {
        return res.status(500).json({ error: '查询聊天室信息失败' });
      }
      if (!row) {
        return res.status(404).json({ error: '找不到匹配的聊天室' });
      }
      const dbPath = row.db_path
      if (!fs.existsSync(dbPath)) {
        return res.status(404).json({ error: 'Chatroom not found' });
      }

      const messages_db = new sqlite3.Database(dbPath);

      chatroomsDb.get("SELECT owner_id FROM chatrooms WHERE id = ?", [chatroom_id], (err, row) => {
        if (err) {
          return res.status(500).json({ success: false, message: 'Database error' });
        }

        if (!row) {
          return res.status(404).json({ success: false, message: 'Chatroom not found' });
        }

        const owner_previous_id = row.owner_id;
        if (owner_previous_id === userId) {
          console.log("accesseble");
          user_db.get("SELECT * FROM users WHERE username = ?", [owner_modified], (err, row) => {
            if (err) {
              return res.status(500).json({ error: '用户数据库查询失败' });
            }
            if (!row) {
              return res.status(404).json({ error: '指定用户不存在' });
            }

            const owner_modified_id = row.id;
            chatroomsDb.get("SELECT * FROM chatrooms WHERE name = ? AND owner = ?", [chatroom_previous, owner_previous], (err, row) => {
              if (err) {
                return res.status(500).json({ error: '数据库查询错误' });
              }
              if (!row) {
                return res.status(400).json({ error: '找不到匹配的聊天室' });
              }

              chatroomsDb.run("UPDATE chatrooms SET name = ?, owner = ?, owner_id = ? WHERE name = ? AND owner = ? AND owner_id = ?",
                [chatroom_modified, owner_modified, owner_modified_id, chatroom_previous, owner_previous, owner_previous_id], (err) => {
                  messages_db.get("SELECT * FROM badges", (err, badgeRow) => {
                    if (err) {
                      console.error('查询 badges 表失败:', err);
                      return res.status(500).json({ error: '查询 badges 表失败' });
                    }

                    if (badgeRow && badgeRow.owner) {
                      try {
                        let ownerList = JSON.parse(badgeRow.owner);
                        ownerList = [];
                        ownerList.push(String(owner_modified_id));
                        const updatedOwnerList = JSON.stringify(ownerList);
                        messages_db.run("UPDATE badges SET owner = ? WHERE owner IS NOT NULL", [updatedOwnerList], (err) => {
                          if (err) {
                            console.error('更新 badges 表失败:', err);
                            return res.status(500).json({ error: '更新 badges 表失败' });
                          }
                          console.log('更新后的 owner 列表:', updatedOwnerList);
                          res.json({ message: '聊天室信息和所有者更新成功' });
                        });

                      } catch (err) {
                        console.error('解析 badges 表数据失败:', err);
                        return res.status(500).json({ error: '解析 badges 表数据失败' });
                      }
                    } else {
                      return res.status(404).json({ error: '没有找到对应的 owner 数据' });
                    }
                  });
                  if (err) {
                    return res.status(500).json({ error: '更新聊天室失败' });
                  }
                });
            });
          });
        } else {
          return res.status(500).json({ error: '你无权更改聊天室信息' });
        }
      });
    });
  })
});

// 跳转后台验证
app.post('/api/verifyChatroomOwner', (req, res) => {
  const token = req.headers.authorization?.split(' ')[1];
  const { chatroom_id } = req.body;

  if (!token) {
    return res.status(401).json({ success: false, message: 'Token is required' });
  }

  jwt.verify(token, JWT_SECRET, (err, decoded) => {
    if (err) {
      console.log('Token is invalid');
      return res.status(402).json({ success: false, message: 'Token is invalid' });
    }
    const userId = decoded.userId;
    chatroomsDb.get("SELECT owner_id FROM chatrooms WHERE id = ?", [chatroom_id], (err, row) => {
      if (err) {
        return res.status(500).json({ success: false, message: 'Database error' });
      }

      if (!row) {
        return res.status(404).json({ success: false, message: 'Chatroom not found' });
      }

      if (row.owner_id === userId) {
        res.json({ success: true, isOwner: true });
      } else {
        res.json({ success: true, isOwner: false });
      }
    });
  })
})

//创建聊天室
app.post('/api/CreateChatRoom', requireUser, (req, res) => {
  const { userId: Id, username: name } = req.user;
  const NewChatroomName = typeof req.body.NewChatroomName === 'string' ? req.body.NewChatroomName.trim() : '';

  if (!NewChatroomName || NewChatroomName.length > 100) {
    return res.status(400).json({ error: '聊天室名称须为 1–100 个字符' });
  }

  const dbName = `${crypto.randomBytes(4).toString('hex')}.db`;
  const dbPath = path.join(__dirname, './messages', dbName);
  const dbPath_relative = path.join('./messages', dbName);

  fs.mkdirSync(path.join(__dirname, './messages'), { recursive: true });

  const db = new sqlite3.Database(dbPath, (err) => {
    if (err) {
      console.error('Error creating new database:', err);
      return res.status(500).json({ error: 'Failed to create new database' });
    }

    db.serialize(() => {
      db.run(`
        CREATE TABLE IF NOT EXISTS messages (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          name TEXT,
          name_id TEXT,
          message TEXT,
          avatar_url TEXT,
          date TEXT,
          badges TEXT,
          type INTEGER,
          isReply TEXT,
          reply TEXT
        )
      `, (err) => {
        if (err) {
          console.error('Error creating messages table:', err);
          return res.status(500).json({ error: 'Failed to create messages table' });
        }

        const ownerList = JSON.stringify([String(Id)]);
        db.run(`CREATE TABLE IF NOT EXISTS badges (
            owner TEXT NOT NULL,
            moderator TEXT
          )
        `, (err) => {
          if (err) {
            console.error('Error creating badges table:', err);
            return res.status(500).json({ error: 'Failed to create badges table' });
          }
          db.run(`
            CREATE TABLE IF NOT EXISTS ban (
              id INTEGER,
              name TEXT
            );
          `);
          // 在 badges 表中插入数据
          const insertBadges = `
            INSERT INTO badges (owner, moderator)
            VALUES (?, ?)
          `;
          db.run(insertBadges, [ownerList, null], function (err) {
            if (err) {
              console.error('Error inserting badges data:', err);
              return res.status(500).json({ error: 'Failed to insert badges data' });
            }
            const insertChatroom = `
                INSERT INTO chatrooms (name, owner, owner_id, db_path)
                VALUES (?, ?, ?, ?)
              `;
            db.close();
            chatroomsDb.run(insertChatroom, [NewChatroomName, name, Id, dbPath_relative], function (err) {
              if (err) {
                fs.unlink(dbPath, () => {});
                if (err.code === 'SQLITE_CONSTRAINT_UNIQUE') {
                  return res.status(400).json({ error: 'Chatroom name already exists' });
                } else {
                  console.error('Error inserting into chatrooms:', err);
                  return res.status(500).json({ error: 'Failed to insert into chatrooms' });
                }
              }
              res.status(201).json({ message: 'Chatroom created successfully', chatroomId: this.lastID });
            });
          });
        })
      })
    })
  })
})

//获取用户详情
app.get('/api/accountInfo', accountInfo);

//编辑用户信息
app.post('/api/editAccount', editAccount);

//文件上传
const uploadDirectory = path.join(__dirname, 'src');
fs.mkdirSync(uploadDirectory, { recursive: true });

const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    cb(null, uploadDirectory);
  },
  filename: function (req, file, cb) {
    cb(null, generateRandomFileName(file.originalname));
  }
});

const upload = multer({ storage, limits: { fileSize: 10 * 1024 * 1024 } });


app.post('/api/upload', requireUser, upload.single('file'), (req, res) => {
  if (!req.file) {
    console.log('No file uploaded.')
    return res.status(400).send('No file uploaded.');
  }
  res.status(200).json({ filename: req.file.filename });
});

//文件接口
app.get('/file/:filename', (req, res) => {
  const filename = req.params.filename;
  if (filename.startsWith('.') || /[\\/]/.test(filename)) {
    return res.sendStatus(404);
  }
  const mimeType = getMimeType(filename);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Type', mimeType);
  if (mimeType === 'application/octet-stream') {
    res.attachment(filename);
    res.setHeader('Content-Type', mimeType);
  }
  res.sendFile(filename, { root: uploadDirectory });
});

//获取聊天室管理员列表
app.get('/api/chatroomModerators', (req, res) => {
  const chatroom_id = req.query.chatroom_id;
  if (!chatroom_id) {
    return res.status(400).json({ error: 'Chatroom Id is required' });
  }

  chatroomsDb.get("SELECT * FROM chatrooms WHERE id =?", [chatroom_id], (err, row) => {
    if (err) {
      return res.status(500).json({ error: '查询聊天室信息失败' });
    }
    if (!row) {
      return res.status(404).json({ error: '找不到匹配的聊天室' });
    }
    const dbPath = row.db_path
    if (!fs.existsSync(dbPath)) {
      return res.status(404).json({ error: 'Chatroom not found' });
    }

    const messages_db = new sqlite3.Database(dbPath);

    messages_db.get("SELECT moderator FROM badges LIMIT 1", (err, badgeRow) => {
      if (err) {
        res.status(500).json({ error: err.message });
        return;
      }
      if (!badgeRow || !badgeRow.moderator) {
        return;
      }
      try {
        let moderatorList = JSON.parse(badgeRow.moderator);
        let resultList = moderatorList.map(item => parseInt(item, 10));
        const placeholders = resultList.map(() => '?').join(',');
        const query = `SELECT username FROM users WHERE id IN (${placeholders})`;

        user_db.all(query, resultList, (err, rows) => {
          if (err) {
            return res.status(500).json({ error: '查询 users 表失败' });
          }
          const usernameList = rows.map(row => row.username);
          res.json({ moderators: usernameList });
        });
      } catch (parseErr) {
        return res.status(500).json({ error: '解析 moderator 数据失败' });
      }
    });
  });
});

//添加管理员
app.post('/api/addModerator', addModerator);

//删除管理员
app.post('/api/deleteModerator', deleteModerator);

//获取所有禁言用户
app.get('/api/allBanAccount', allBanAccount);

//添加禁言用户
app.post('/api/banAccount', addBanAccount);

//删去禁言用户
app.post('/api/deleteBanAccount', deleteBanAccount);

//获取所有身份组
app.get('/api/allBadges', allBadges);

//添加身份组
app.post('/api/addBadgesAccount', addBadgesAccount);

//删除身份组
app.post('/api/deleteBadgesAccount', deleteBadgesAccount);

//删除身份组2
app.post('/api/deleteBadges', deleteBadges);

//删除聊天记录
app.post('/api/deleteMessages', deleteMessages);

//删除聊天室
app.post('/api/deleteChatrooms', deleteChatrooms);

//获取服务器运行状态
app.get('/api/ServerStatus', ServerStatus);

function getMimeType(filename) {
  const ext = path.extname(filename).toLowerCase();
  switch (ext) {
    case '.jpg':
    case '.jpeg':
      return 'image/jpeg';
    case '.png':
      return 'image/png';
    case '.gif':
      return 'image/gif';
    case '.mp4':
      return 'video/mp4';
    case '.webm':
      return 'video/webm';
    case '.ogg':
      return 'video/ogg';
    default:
      return 'application/octet-stream';
  }
}

//生成随机文件名
function generateRandomFileName(originalName) {
  const ext = path.extname(originalName);
  const baseName = path.basename(originalName, ext);
  const randomString = Math.random().toString(36).substring(2, 8);
  return `${baseName}-${randomString}${ext}`;
}

// HTTP 升级为 WebSocket 连接
server.on('upgrade', (req, socket, head) => {
  if (frontendOrigin && req.headers.origin && req.headers.origin !== frontendOrigin) {
    socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
    return;
  }
  wss.handleUpgrade(req, socket, head, (ws) => {
    wss.emit('connection', ws, req);
  });
});

chatroomsDb.all('PRAGMA table_info(chatrooms)', (err, columns) => {
  if (err) throw err;
  const listen = () => server.listen(port, host, () => {
    console.log(`Server listening on ${host}:${port}`);
  });
  if (columns.some(column => column.name === 'owner')) {
    listen();
  } else {
    chatroomsDb.run('ALTER TABLE chatrooms ADD COLUMN owner TEXT', error => {
      if (error) throw error;
      listen();
    });
  }
});
