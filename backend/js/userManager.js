const sqlite3 = require('sqlite3').verbose();
const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');

const user_db = new sqlite3.Database('./users.db');
const { jwtSecret: JWT_SECRET } = require('../runtime');

const login = (req, res) => {
    const { username, password } = req.body;
    if (typeof username !== 'string' || typeof password !== 'string') {
        return res.status(400).json({ error: '请输入用户名和密码' });
    }

    user_db.get("SELECT * FROM users WHERE username = ?", [username], (err, row) => {
        if (err || !row) {
            return res.status(400).json({ error: '用户名或密码不正确' });
        }

        bcrypt.compare(password, row.password, (err, result) => {
            if (err || !result) {
                return res.status(400).json({ error: '用户名或密码不正确' });
            }

            const token = jwt.sign({ userId: row.id, username: row.username, user_avatar: row.avatar }, JWT_SECRET);

            res.json({ message: '登陆成功', token })
        })
    })
}

const register = (req, res) => {
    const { username, password, avatar_url } = req.body;
    if (typeof username !== 'string' || !username.trim() || typeof password !== 'string' || !password) {
        return res.status(400).json({ error: '请输入用户名和密码' });
    }
    user_db.get("SELECT * FROM users WHERE username = ?", [username], (err, row) => {
        if (err) {
            return res.status(500).json({ error: '数据库查询错误' });
        }
        if (row) {
            return res.status(400).json({ error: '用户名已存在' });
        }
        bcrypt.hash(password, 10, (err, hashedPassword) => {
            if (err) {
                return res.status(500).json({ error: 'Failed to hash password' });
            }
            const stmt = user_db.prepare("INSERT INTO users (username, password, avatar) VALUES (?, ?, ?)");
            stmt.run(username, hashedPassword, avatar_url, function (err) {
                if (err) {
                    return res.status(500).json({ error: 'Failed to register user' });
                }
                res.status(201).json({ message: 'User registered successfully' });
            });
            stmt.finalize();
        });
    });
}

module.exports = {
    login,
    register,
}
