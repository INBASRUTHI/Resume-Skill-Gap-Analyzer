from flask import Flask, request, jsonify
from pathlib import Path
import sqlite3
from datetime import datetime, timezone

BASE = Path(__file__).resolve().parent.parent
DB = BASE / "database" / "skills.db"
app = Flask(__name__, static_folder=str(BASE / "frontend"), static_url_path="")

def connect():
    db = sqlite3.connect(DB)
    db.row_factory = sqlite3.Row
    db.execute("PRAGMA foreign_keys = ON")
    return db

def init_db():
    DB.parent.mkdir(exist_ok=True)
    with connect() as db:
        db.executescript("""
        CREATE TABLE IF NOT EXISTS roles(id INTEGER PRIMARY KEY, name TEXT UNIQUE NOT NULL);
        CREATE TABLE IF NOT EXISTS skills(id INTEGER PRIMARY KEY, name TEXT UNIQUE NOT NULL,
          resource TEXT NOT NULL, hours INTEGER NOT NULL);
        CREATE TABLE IF NOT EXISTS requirements(role_id INTEGER REFERENCES roles(id),
          skill_id INTEGER REFERENCES skills(id), level INTEGER NOT NULL CHECK(level BETWEEN 1 AND 5),
          PRIMARY KEY(role_id, skill_id));
        CREATE TABLE IF NOT EXISTS analyses(id INTEGER PRIMARY KEY, role_id INTEGER REFERENCES roles(id),
          created TEXT NOT NULL, score REAL NOT NULL, details TEXT NOT NULL);
        """)
        catalog = [
          ("HTML","https://developer.mozilla.org/en-US/docs/Web/HTML",8),
          ("CSS","https://developer.mozilla.org/en-US/docs/Web/CSS",12),
          ("JavaScript","https://developer.mozilla.org/en-US/docs/Web/JavaScript",25),
          ("React","https://react.dev/learn",25),
          ("Python","https://docs.python.org/3/tutorial/",20),
          ("SQL","https://www.postgresql.org/docs/current/tutorial.html",15),
          ("Flask","https://flask.palletsprojects.com/en/stable/tutorial/",15),
          ("Git","https://git-scm.com/book/en/v2",8),
          ("Excel","https://support.microsoft.com/excel",12),
          ("Power BI","https://learn.microsoft.com/en-us/training/powerplatform/power-bi/",20),
          ("Statistics","https://www.khanacademy.org/math/statistics-probability",20),
          ("Pandas","https://pandas.pydata.org/docs/getting_started/",18)
        ]
        db.executemany("INSERT OR IGNORE INTO skills(name,resource,hours) VALUES(?,?,?)",catalog)
        roles = {
          "Frontend Developer":{"HTML":4,"CSS":4,"JavaScript":4,"React":3,"Git":3},
          "Python Developer":{"Python":4,"SQL":3,"Flask":3,"Git":3},
          "Data Analyst":{"Python":3,"SQL":4,"Excel":4,"Power BI":3,"Statistics":3,"Pandas":3}
        }
        for name, req in roles.items():
            db.execute("INSERT OR IGNORE INTO roles(name) VALUES(?)",(name,))
            rid=db.execute("SELECT id FROM roles WHERE name=?",(name,)).fetchone()[0]
            for skill, level in req.items():
                sid=db.execute("SELECT id FROM skills WHERE name=?",(skill,)).fetchone()[0]
                db.execute("INSERT OR IGNORE INTO requirements VALUES(?,?,?)",(rid,sid,level))

@app.get("/")
def home():
    return app.send_static_file("index.html")

@app.get("/api/roles")
def roles():
    with connect() as db:
        result=[]
        for role in db.execute("SELECT * FROM roles ORDER BY name"):
            skills=db.execute("""SELECT s.id,s.name,s.resource,s.hours,r.level
              FROM requirements r JOIN skills s ON s.id=r.skill_id
              WHERE r.role_id=? ORDER BY s.name""",(role["id"],)).fetchall()
            result.append({**dict(role),"skills":[dict(s) for s in skills]})
    return jsonify(result)

@app.post("/api/analyze")
def analyze():
    data=request.get_json(silent=True)
    if not isinstance(data,dict) or type(data.get("role_id")) is not int or not isinstance(data.get("levels"),dict):
        return jsonify(error="Provide a role and skill levels."),400
    with connect() as db:
        role=db.execute("SELECT * FROM roles WHERE id=?",(data["role_id"],)).fetchone()
        if not role: return jsonify(error="Unknown role."),404
        rows=db.execute("""SELECT s.id,s.name,s.resource,s.hours,r.level
          FROM requirements r JOIN skills s ON s.id=r.skill_id
          WHERE r.role_id=? ORDER BY s.name""",(role["id"],)).fetchall()
        levels=data["levels"]
        allowed={str(r["id"]) for r in rows}
        if not rows or any(k not in allowed or type(v) is not int or not 0<=v<=5 for k,v in levels.items()):
            return jsonify(error="Invalid skill levels (use integers 0–5)."),400
        details=[]
        for r in rows:
            current=levels.get(str(r["id"]),0)
            gap=max(0,r["level"]-current)
            details.append({**dict(r),"current":current,"gap":gap,
              "priority":round(gap/r["level"]*100,1),
              "estimated_hours":round(r["hours"]*gap/r["level"])})
        score=round(100*sum(min(d["current"],d["level"]) for d in details)/sum(d["level"] for d in details),1)
        details.sort(key=lambda d:(-d["priority"],-d["gap"],d["name"]))
        import json
        created=datetime.now(timezone.utc).isoformat()
        cur=db.execute("INSERT INTO analyses(role_id,created,score,details) VALUES(?,?,?,?)",
          (role["id"],created,score,json.dumps(details)))
        result={"id":cur.lastrowid,"role":role["name"],"created":created,"score":score,"details":details}
    return jsonify(result),201

@app.get("/api/history")
def history():
    import json
    with connect() as db:
        rows=db.execute("""SELECT a.*,r.name AS role FROM analyses a
          JOIN roles r ON r.id=a.role_id ORDER BY a.id DESC LIMIT 30""").fetchall()
        return jsonify([{**dict(r),"details":json.loads(r["details"])} for r in rows])


# Resume text is processed in memory; the original file is never saved.
import io
import re
import zipfile
from xml.etree import ElementTree
from flask import abort

app.config['MAX_CONTENT_LENGTH'] = 5 * 1024 * 1024
ALIASES = {
    'HTML': ['html', 'html5'], 'CSS': ['css', 'css3'],
    'JavaScript': ['javascript', 'java script', 'ecmascript', 'js'],
    'React': ['react', 'reactjs', 'react.js'], 'Python': ['python'],
    'SQL': ['sql', 'mysql', 'postgresql', 'sqlite'], 'Flask': ['flask'],
    'Git': ['git', 'github', 'gitlab'], 'Excel': ['excel', 'ms excel'],
    'Power BI': ['power bi', 'powerbi'], 'Statistics': ['statistics', 'statistical analysis'],
    'Pandas': ['pandas']
}

def extract_text(filename, content):
    ext = Path(filename).suffix.lower()
    if ext == '.txt':
        return content.decode('utf-8-sig', errors='replace')
    if ext == '.pdf':
        from pypdf import PdfReader
        reader = PdfReader(io.BytesIO(content))
        if reader.is_encrypted:
            raise ValueError('Password-protected PDFs are not supported.')
        if len(reader.pages) > 50:
            raise ValueError('Please use a resume with at most 50 pages.')
        return '\n'.join(page.extract_text() or '' for page in reader.pages)
    if ext == '.docx':
        with zipfile.ZipFile(io.BytesIO(content)) as z:
            info = z.getinfo('word/document.xml')
            if info.file_size > 10 * 1024 * 1024:
                raise ValueError('Document is too large after extraction.')
            root = ElementTree.fromstring(z.read(info))
            ns = {'w': 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'}
            return '\n'.join(' '.join(t.text or '' for t in p.findall('.//w:t', ns))
                             for p in root.findall('.//w:p', ns))
    raise ValueError('Use a PDF, DOCX or TXT resume.')

@app.errorhandler(413)
def too_large(error):
    return jsonify(error='Resume must be under 5 MB.'), 413

@app.post('/api/resume')
def resume():
    file = request.files.get('resume')
    if not file or not file.filename:
        return jsonify(error='Choose a resume file.'), 400
    if Path(file.filename).suffix.lower() not in {'.pdf', '.docx', '.txt'}:
        return jsonify(error='Use a PDF, DOCX or TXT resume.'), 400
    try:
        text = extract_text(file.filename, file.read())
    except Exception:
        return jsonify(error='Could not read this file. Use a valid, unprotected PDF, DOCX or UTF-8 TXT.'), 400
    if not text.strip():
        return jsonify(error='No text found. Scanned PDFs need OCR first; upload a text-based file.'), 400
    detected = []
    for skill, aliases in ALIASES.items():
        if any(re.search(r'(?<![\w])' + re.escape(a) + r'(?![\w])', text, re.I) for a in aliases):
            detected.append(skill)
    return jsonify(detected=detected, message='Skills inferred from keywords. Review all levels before analysis.')

if __name__ == "__main__":
    init_db()
    app.run(host="127.0.0.1",port=5000,debug=False)
