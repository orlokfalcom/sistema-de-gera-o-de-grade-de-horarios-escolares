# H.E.I — Horário Escolar Inteligente

Aplicação web para cadastro de turmas, disciplinas, professores, salas, cargas horárias, disponibilidade docente (por dia ou por aula), geração otimizada de horários e exportação para Excel/PDF.

Funciona **100% no navegador (pronta para GitHub Pages)** com salvamento automático em `localStorage` e backup em JSON, e também mantém suporte opcional ao servidor local Python/Flask com SQLite (`app.py`).

## Principais recursos
- **Motor de otimização no navegador (`static/engine.js`)**: algoritmo CSP com heurística MRV e múltiplas rodadas para evitar conflitos obrigatórios (turma, professor, sala e indisponibilidade) e minimizar aulas consecutivas da mesma disciplina.
- **Disponibilidade docente granular**: bloqueio de dias inteiros ou períodos específicos por professor, com estado persistido corretamente.
- **Visualizações da grade**: consulte o resultado **Por Turma**, **Por Professor** ou **Por Sala**, com resumo de métricas pedagógicas e impressão/PDF limpa.
- **Excel (.xlsx) sem servidor**: download do modelo, importação de planilhas e exportação em múltiplas abas (*Grade Geral*, *Por Turma* e *Por Professor*) via SheetJS.
- **Escola de exemplo + Backup JSON**: teste em 1 clique com “Carregar exemplo” e salve/restaure todos os dados em `.json`.

---

## Como publicar no GitHub Pages

O projeto já inclui `index.html` na raiz (com caminhos relativos), `.nojekyll` e o workflow automático `.github/workflows/pages.yml`.

1. Inicialize o repositório Git e envie para o GitHub:

```bash
git init
git add .
git commit -m "Configura H.E.I para GitHub Pages"
git branch -M main
git remote add origin https://github.com/SEU_USUARIO/SEU_REPOSITORIO.git
git push -u origin main
```

2. No GitHub, acesse **Settings → Pages**.
3. Em **Build and deployment → Source**, selecione **GitHub Actions** (recomendado — usa `.github/workflows/pages.yml` automaticamente) ou **Deploy from a branch** (`main` / `/ (root)`).
4. Aguarde a conclusão do workflow na aba **Actions** e acesse:
   `https://SEU_USUARIO.github.io/SEU_REPOSITORIO/`

---

## Como executar localmente

### Opção 1 — Modo estático (idêntico ao GitHub Pages)
Basta servir a pasta com qualquer servidor HTTP local (ou abrir `index.html`):

```bash
python -m http.server 8000
```

Acesse `http://127.0.0.1:8000`.

### Opção 2 — Modo servidor Python/Flask + SQLite (opcional)

```bash
python -m venv .venv
# Windows:
.venv\Scripts\activate
# Linux/macOS:
# source .venv/bin/activate

pip install -r requirements.txt
python app.py
```

Acesse `http://127.0.0.1:5000`. Os dados serão gravados em `hie.db`.

---

## Importante
O sistema não inclui uma matriz curricular oficial pré-carregada (o botão *Carregar exemplo* serve apenas para demonstração). A escola deve importar ou cadastrar a matriz vigente aplicável à rede, etapa, ano letivo e curso.
