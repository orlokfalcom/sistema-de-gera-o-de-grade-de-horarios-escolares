# Senhas Iniciais — H.E.I (Horário Escolar Inteligente)

> **Atenção:** Altere as senhas iniciais após o primeiro acesso usando o botão **🔑 Senha** na barra superior.

## Credenciais iniciais de acesso

No campo **Usuário ou E-mail Institucional**, você pode entrar usando o **usuário** ou o **e-mail institucional** cadastrado no banco de dados:

| Usuário | E-mail Institucional | Nome / Perfil | Senha Inicial |
| :--- | :--- | :--- | :--- |
| `admin` | `admin@escola.edu.br` | Administrador | `Admin@2026` |
| `direcao` | `direcao@escola.edu.br` | Direção Escolar | `Direcao@2026` |
| `coordenacao` | `coordenacao@escola.edu.br` | Coordenação Pedagógica | `Coord@2026` |
| `secretaria` | `secretaria@escola.edu.br` | Secretaria Escolar | `Secretaria@2026` |

## Perfis de acesso (RBAC) e governança

| Perfil | Permissões principais |
| :--- | :--- |
| `Administrador` | Acesso total, **Gestão de Usuários** (criar, redefinir senhas e remover contas), **Trilha de Auditoria** e limpeza de dados |
| `Direção` | Gestão escolar completa, **Trilha de Auditoria**, exportação de relatórios executivos e limpeza de dados |
| `Coordenação` | Planejamento pedagógico, ementas, turmas, docentes, cargas, geração/edição de grades e configurações |
| `Secretaria` | Cadastros operacionais, consulta/impressão de grades, Substituto Rápido, WhatsApp e calendário `.ics` |

## Validação no banco de dados e cadastro de novos usuários

- Ao tentar acessar o sistema, o H.E.I consulta diretamente o banco de usuários cadastrados (tabela `users` no SQLite `hie.db` no modo servidor, ou base local `hie_auth_users_v1` no modo navegador) verificando:
  1. Se o **usuário** ou **e-mail institucional** existe no banco de dados;
  2. Se a **senha informada** confere com o hash armazenado para aquela conta.
- Contas não cadastradas ou removidas têm o acesso bloqueado imediatamente.
- Para cadastrar novos usuários com **e-mail institucional**, acesse com o perfil **Administrador** em **Configurações → Gestão de Usuários e Perfis de Acesso**.

## Comportamento de sessão

- **Sempre deslogado ao carregar o site:** a sessão autenticada existe apenas em memória (não utiliza cookies persistentes, `sessionStorage` nem grava estado logado em `localStorage`). Ao recarregar a página, abrir em nova aba ou retornar pelo histórico do navegador, o sistema sempre solicita login novamente.
- **Alteração de senha:** após autenticar, clique em **🔑 Senha** na barra superior para trocar a senha do usuário conectado (mínimo de 6 caracteres).
  - No **Modo Navegador (GitHub Pages)**, o novo hash com salt é salvo localmente no navegador (`hie_auth_users_v1`).
  - No **Modo Servidor (Flask + SQLite)**, o novo hash PBKDF2-SHA256 é gravado na tabela `users` em `hie.db`.
- **Encerramento manual:** clique em **Sair** na barra superior para encerrar a sessão imediatamente e voltar à tela de login.
