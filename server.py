"""
Exora Corporate Finance Tracker — Flask Backend
DB path, secret key and port read from .env file (no hardcoding).
"""

import os
import hashlib
import sqlite3
from datetime import date, timedelta
from functools import wraps
from flask import (
    Flask, request, jsonify, session,
    send_from_directory, redirect
)

# ─── Load .env manually (no extra library needed) ────────────────────────────

def load_env(path='.env'):
    """Read KEY=VALUE pairs from a .env file into os.environ."""
    env_file = os.path.join(os.path.dirname(os.path.abspath(__file__)), path)
    if not os.path.exists(env_file):
        return
    with open(env_file) as f:
        for line in f:
            line = line.strip()
            if not line or line.startswith('#') or '=' not in line:
                continue
            key, _, value = line.partition('=')
            os.environ.setdefault(key.strip(), value.strip())

load_env()

# ─── Config (all from .env) ───────────────────────────────────────────────────

BASE_DIR   = os.path.dirname(os.path.abspath(__file__))
STATIC_DIR = os.path.join(BASE_DIR, 'static')

DB_PATH    = os.environ.get('DB_PATH', os.path.join(BASE_DIR, 'exora.db'))
SECRET_KEY = os.environ.get('SECRET_KEY', 'change-me')
PORT       = int(os.environ.get('PORT', 8000))

# ─── Flask App ────────────────────────────────────────────────────────────────

app = Flask(__name__, static_folder=STATIC_DIR, static_url_path='')
app.secret_key = SECRET_KEY
app.config['SESSION_COOKIE_SAMESITE'] = 'Lax'

# ─── DB Connection ────────────────────────────────────────────────────────────

def get_db():
    """
    Opens a connection to the SQLite DB specified in DB_PATH.
    Tables must already exist — run schema.sql and seed.sql first.
    """
    if not os.path.exists(DB_PATH):
        raise RuntimeError(
            f"Database not found at: {DB_PATH}\n"
            "Please run:  sqlite3 exora.db < schema.sql\n"
            "Then run:    sqlite3 exora.db < seed.sql"
        )
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode=WAL")
    conn.execute("PRAGMA foreign_keys=ON")
    return conn


def row_to_dict(row):
    return dict(row) if row else None


def _hash_pw(password: str) -> str:
    return hashlib.sha256(password.encode()).hexdigest()

# ─── Auth Decorator ───────────────────────────────────────────────────────────

def login_required(f):
    @wraps(f)
    def decorated(*args, **kwargs):
        if not session.get('logged_in'):
            if request.path.startswith('/api/'):
                return jsonify({'error': 'Unauthorized', 'logged_in': False}), 401
            return redirect('/')
        return f(*args, **kwargs)
    return decorated

# ─── Page Routes ──────────────────────────────────────────────────────────────

@app.route('/')
def index():
    if session.get('logged_in'):
        return redirect('/dashboard')
    return send_from_directory(STATIC_DIR, 'login.html')


@app.route('/dashboard')
@login_required
def dashboard():
    return send_from_directory(STATIC_DIR, 'index.html')

# ─── Auth API ─────────────────────────────────────────────────────────────────

@app.route('/api/login', methods=['POST'])
def api_login():
    data     = request.get_json(silent=True) or {}
    username = (data.get('username') or '').strip()
    password = data.get('password') or ''

    if not username or not password:
        return jsonify({'success': False, 'message': 'Username and password required'}), 400

    with get_db() as conn:
        user = conn.execute(
            "SELECT * FROM users WHERE username = ? AND password = ?",
            (username, _hash_pw(password))
        ).fetchone()

    if user:
        session['logged_in'] = True
        session['username']   = username
        session['user_id']    = user['id']
        return jsonify({'success': True, 'username': username})
    return jsonify({'success': False, 'message': 'Invalid username or password'}), 401


@app.route('/api/logout', methods=['POST'])
def api_logout():
    session.clear()
    return jsonify({'success': True})


@app.route('/api/me')
@login_required
def api_me():
    return jsonify({'logged_in': True, 'username': session.get('username')})

# ─── Transactions API ─────────────────────────────────────────────────────────

@app.route('/api/transactions', methods=['GET'])
@login_required
def api_get_transactions():
    tx_type   = request.args.get('type', 'all')
    category  = request.args.get('category', '')
    search    = request.args.get('search', '').strip()
    limit     = min(int(request.args.get('limit', 100)), 500)
    offset    = int(request.args.get('offset', 0))
    date_from = request.args.get('date_from', '')
    date_to   = request.args.get('date_to', '')

    sql    = "SELECT * FROM transactions WHERE 1=1"
    params = []

    if tx_type and tx_type != 'all':
        sql += " AND type = ?";  params.append(tx_type)
    if category:
        sql += " AND category = ?";  params.append(category)
    if search:
        sql += " AND (company LIKE ? OR reason LIKE ?)";  params += [f'%{search}%', f'%{search}%']
    if date_from:
        sql += " AND tx_date >= ?";  params.append(date_from)
    if date_to:
        sql += " AND tx_date <= ?";  params.append(date_to)

    count_sql = sql.replace("SELECT *", "SELECT COUNT(*)", 1)

    sql += " ORDER BY tx_date DESC, id DESC LIMIT ? OFFSET ?"
    params += [limit, offset]

    with get_db() as conn:
        rows  = conn.execute(sql, params).fetchall()
        total = conn.execute(count_sql, params[:-2]).fetchone()[0]

    return jsonify({
        'transactions': [row_to_dict(r) for r in rows],
        'total': total, 'limit': limit, 'offset': offset
    })


@app.route('/api/transactions', methods=['POST'])
@login_required
def api_add_transaction():
    data     = request.get_json(silent=True) or {}
    tx_type  = (data.get('type') or '').strip()
    company  = (data.get('company') or '').strip()
    amount   = data.get('amount')
    category = (data.get('category') or '').strip()
    tx_date  = (data.get('date') or date.today().isoformat()).strip()
    reason   = (data.get('reason') or '').strip()
    frequency = (data.get('frequency') or '').strip()
    next_due  = (data.get('next_due') or '').strip()

    errors = []
    if tx_type not in ('in', 'out', 'auto'):
        errors.append("type must be 'in', 'out', or 'auto'")
    if not company:
        errors.append("company is required")
    try:
        amount = float(amount)
        if amount <= 0: raise ValueError
    except (TypeError, ValueError):
        errors.append("amount must be a positive number")
    if errors:
        return jsonify({'success': False, 'errors': errors}), 400

    with get_db() as conn:
        cur = conn.execute(
            """INSERT INTO transactions
               (type, company, amount, category, tx_date, reason, frequency, next_due)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?)""",
            (tx_type, company, amount, category, tx_date, reason,
             frequency if tx_type == 'auto' else None,
             next_due  if tx_type == 'auto' else None)
        )
        conn.commit()
        row = conn.execute("SELECT * FROM transactions WHERE id = ?", (cur.lastrowid,)).fetchone()

    return jsonify({'success': True, 'transaction': row_to_dict(row)}), 201


@app.route('/api/transactions/<int:tx_id>', methods=['GET'])
@login_required
def api_get_transaction(tx_id):
    with get_db() as conn:
        row = conn.execute("SELECT * FROM transactions WHERE id = ?", (tx_id,)).fetchone()
    if not row:
        return jsonify({'error': 'Transaction not found'}), 404
    return jsonify(row_to_dict(row))


@app.route('/api/transactions/<int:tx_id>', methods=['PUT'])
@login_required
def api_update_transaction(tx_id):
    data = request.get_json(silent=True) or {}
    with get_db() as conn:
        existing = conn.execute("SELECT * FROM transactions WHERE id = ?", (tx_id,)).fetchone()
        if not existing:
            return jsonify({'error': 'Transaction not found'}), 404

        tx_type   = data.get('type',      existing['type'])
        company   = data.get('company',   existing['company'])
        amount    = data.get('amount',    existing['amount'])
        category  = data.get('category',  existing['category'])
        tx_date   = data.get('date',      existing['tx_date'])
        reason    = data.get('reason',    existing['reason'])
        frequency = data.get('frequency', existing['frequency'])
        next_due  = data.get('next_due',  existing['next_due'])

        try: amount = float(amount)
        except (TypeError, ValueError):
            return jsonify({'error': 'Invalid amount'}), 400

        conn.execute(
            """UPDATE transactions SET type=?, company=?, amount=?, category=?,
               tx_date=?, reason=?, frequency=?, next_due=?, updated_at=datetime('now')
               WHERE id=?""",
            (tx_type, company, amount, category, tx_date, reason, frequency, next_due, tx_id)
        )
        conn.commit()
        row = conn.execute("SELECT * FROM transactions WHERE id = ?", (tx_id,)).fetchone()

    return jsonify({'success': True, 'transaction': row_to_dict(row)})


@app.route('/api/transactions/<int:tx_id>', methods=['DELETE'])
@login_required
def api_delete_transaction(tx_id):
    with get_db() as conn:
        row = conn.execute("SELECT id FROM transactions WHERE id = ?", (tx_id,)).fetchone()
        if not row:
            return jsonify({'error': 'Transaction not found'}), 404
        conn.execute("DELETE FROM transactions WHERE id = ?", (tx_id,))
        conn.commit()
    return jsonify({'success': True, 'deleted_id': tx_id})

# ─── Dashboard Stats API ──────────────────────────────────────────────────────

@app.route('/api/stats')
@login_required
def api_stats():
    with get_db() as conn:
        inflow  = conn.execute("SELECT COALESCE(SUM(amount),0) AS s, COUNT(*) AS c FROM transactions WHERE type='in'").fetchone()
        outflow = conn.execute("SELECT COALESCE(SUM(amount),0) AS s, COUNT(*) AS c FROM transactions WHERE type='out'").fetchone()
        auto    = conn.execute("SELECT COALESCE(SUM(amount),0) AS s, COUNT(*) AS c FROM transactions WHERE type='auto'").fetchone()
        total_c = conn.execute("SELECT COUNT(*) AS c FROM transactions").fetchone()
        cats    = conn.execute(
            """SELECT category, type, SUM(amount) AS total, COUNT(*) AS cnt
               FROM transactions WHERE category != '' AND category IS NOT NULL
               GROUP BY category, type ORDER BY total DESC"""
        ).fetchall()
        recent  = conn.execute(
            "SELECT * FROM transactions ORDER BY tx_date DESC, id DESC LIMIT 8"
        ).fetchall()

    return jsonify({
        'net_balance': round(inflow['s'] - outflow['s'] - auto['s'], 2),
        'total_count': total_c['c'],
        'inflow':  {'amount': round(inflow['s'],  2), 'count': inflow['c']},
        'outflow': {'amount': round(outflow['s'], 2), 'count': outflow['c']},
        'auto':    {'amount': round(auto['s'],    2), 'count': auto['c']},
        'categories': [row_to_dict(r) for r in cats],
        'recent':     [row_to_dict(r) for r in recent]
    })

# ─── Auto-Pay: Process Due Payments ──────────────────────────────────────────

@app.route('/api/autopay/process', methods=['POST'])
@login_required
def api_process_autopay():
    today     = date.today().isoformat()
    processed = []

    with get_db() as conn:
        due = conn.execute(
            "SELECT * FROM transactions WHERE type='auto' AND next_due <= ?", (today,)
        ).fetchall()

        for row in due:
            conn.execute(
                """INSERT INTO transactions (type, company, amount, category, tx_date, reason)
                   VALUES ('out', ?, ?, ?, ?, ?)""",
                (row['company'], row['amount'], row['category'],
                 today, f"Auto-payment: {row['reason'] or row['company']}")
            )
            try:    nd = date.fromisoformat(row['next_due'])
            except: nd = date.today()

            freq = (row['frequency'] or 'Monthly').lower()
            if   freq == 'weekly':    nd += timedelta(weeks=1)
            elif freq == 'quarterly':
                m = nd.month + 3; y = nd.year + (1 if m > 12 else 0); m = m if m <= 12 else m - 12
                nd = nd.replace(year=y, month=m)
            elif freq == 'annually':  nd = nd.replace(year=nd.year + 1)
            else:                     # monthly
                m = nd.month + 1; y = nd.year + (1 if m > 12 else 0); m = m if m <= 12 else m - 12
                nd = nd.replace(year=y, month=m)

            conn.execute(
                "UPDATE transactions SET next_due=?, updated_at=datetime('now') WHERE id=?",
                (nd.isoformat(), row['id'])
            )
            processed.append({'id': row['id'], 'company': row['company'],
                               'amount': row['amount'], 'new_next_due': nd.isoformat()})
        conn.commit()

    return jsonify({'success': True, 'processed': processed, 'count': len(processed)})

# ─── Budgets API ──────────────────────────────────────────────────────────────

@app.route('/api/budgets', methods=['GET'])
@login_required
def api_get_budgets():
    with get_db() as conn:
        rows = conn.execute("SELECT * FROM budgets ORDER BY category").fetchall()
    return jsonify([row_to_dict(r) for r in rows])

@app.route('/api/budgets', methods=['POST'])
@login_required
def api_set_budget():
    data = request.get_json(silent=True) or {}
    category = (data.get('category') or '').strip()
    limit = data.get('limit')

    if not category:
        return jsonify({'success': False, 'message': 'Category required'}), 400
    try:
        limit = float(limit)
        if limit <= 0: raise ValueError
    except (TypeError, ValueError):
        return jsonify({'success': False, 'message': 'Invalid limit'}), 400

    with get_db() as conn:
        conn.execute(
            """INSERT INTO budgets (category, monthly_limit) VALUES (?, ?)
               ON CONFLICT(category) DO UPDATE SET monthly_limit=excluded.monthly_limit, updated_at=datetime('now')""",
            (category, limit)
        )
        conn.commit()
    return jsonify({'success': True})

@app.route('/api/budgets/<category>', methods=['DELETE'])
@login_required
def api_delete_budget(category):
    with get_db() as conn:
        conn.execute("DELETE FROM budgets WHERE category = ?", (category,))
        conn.commit()
    return jsonify({'success': True})

# ─── Settings / Password API ──────────────────────────────────────────────────

@app.route('/api/password', methods=['PUT'])
@login_required
def api_change_password():
    data = request.get_json(silent=True) or {}
    current_pw = data.get('current_pw') or ''
    new_pw = data.get('new_pw') or ''

    if not current_pw or not new_pw:
        return jsonify({'success': False, 'message': 'Current and new passwords required'}), 400

    user_id = session.get('user_id')
    with get_db() as conn:
        user = conn.execute("SELECT password FROM users WHERE id = ?", (user_id,)).fetchone()
        if not user or user['password'] != _hash_pw(current_pw):
            return jsonify({'success': False, 'message': 'Incorrect current password'}), 401

        conn.execute("UPDATE users SET password = ? WHERE id = ?", (_hash_pw(new_pw), user_id))
        conn.commit()

    return jsonify({'success': True})

# ─── Utility APIs ─────────────────────────────────────────────────────────────

@app.route('/api/companies')
@login_required
def api_companies():
    with get_db() as conn:
        rows = conn.execute("SELECT DISTINCT company FROM transactions ORDER BY company").fetchall()
    return jsonify([r['company'] for r in rows])


@app.route('/api/categories')
@login_required
def api_categories():
    with get_db() as conn:
        rows = conn.execute(
            "SELECT DISTINCT category FROM transactions WHERE category != '' ORDER BY category"
        ).fetchall()
    return jsonify([r['category'] for r in rows])

# ─── Run ──────────────────────────────────────────────────────────────────────

if __name__ == '__main__':
    print(f"[DB]    Using database : {DB_PATH}")
    print(f"[START] Server running : http://127.0.0.1:{PORT}")
    app.run(debug=True, port=PORT)
