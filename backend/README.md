# Resume-based Skill Gap Analyzer

From the extracted project root, with Python 3.10+ installed:

```
python -m pip install flask pypdf
python backend/app.py
```

Open http://127.0.0.1:5000 in your browser. Do not open index.html directly.

Upload a text-based PDF, DOCX or UTF-8 TXT (up to 5 MB). Scanned PDFs need OCR before upload; password-protected PDFs are unsupported. Choose a target role, review suggested levels, and analyze. Each detected skill starts at level 1; missing skills start at 0. Change these based on actual ability. Switching roles resets manual ratings but retains detected skills. The keyword matcher is not an AI model and cannot verify experience or proficiency; it can miss synonyms or match skills mentioned in other contexts. Role requirements and hours are illustrative. Match = sum of min(current, target) / sum of target, times 100. Roadmap prioritizes relative gaps. History stores role, scores and skill levels, not resume files or text. Uploads are processed in memory. Database is local and initialized automatically. The app is for local demonstration, not production deployment.
