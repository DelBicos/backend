<p align="center">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="./src/assets/DelBicos_git.png">
      <source media="(prefers-color-scheme: light)" srcset="./src/assets/DelBicos_LogoH.png">
      <img alt="Shows a black logo in light color mode and a white one in dark color mode." src="./src/assets/DelBicos_git.png">
    </picture>
</p>

<p align="center">

[Sobre](#-delbicos-backend) | [Ambientes](#-ambientes) | [Novidades](#-novidades-de-28-a-3011) | [Tecnologias](#️-tecnologies) | [Time](#-team) | [Estrutura](#-estrutura) | [Endpoints](#endpoints-usage) | [App](https://github.com/DelBicos/frontend) | [Docs](https://github.com/DelBicos/docs)

</p>

# 💻 DelBicos Backend

API do DelBicos em TypeScript e Express. O app ([DelBicos/frontend](https://github.com/DelBicos/frontend)) não é fronteira de segurança: a regra de negócio fica aqui.

Postgres (Sequelize) guarda usuários, profissionais, serviços, agenda, pagamentos e o restante do negócio. MongoDB guarda só o chat e o log de login. Stripe cobra. Azure Blob Storage guarda imagem pública e documento privado. Um serviço Python (`nlp-service`) classifica a intenção do chatbot (TF-IDF + SVM). Não é um modelo generativo. A busca de serviços (barra de busca e chatbot) usa a busca textual do próprio Postgres, em português e sem acentos.

## 🌐 Ambientes

| Ambiente | Branch | Onde roda a API |
| --- | --- | --- |
| Produção | `main` | Azure App Service, com a Render como reserva do site da Vercel |
| Homologação | `stag` | Azure App Service próprio, com banco Postgres separado |

O fluxo é sempre PR para a `stag` e depois uma PR de release da `stag` para a `main`. O workflow `deploy-azure-backend.yml` publica um deploy por vez em cada branch. A API não tem domínio próprio: cada site chama a sua API, e o endereço vem da configuração de cada ambiente, nunca do código. O desenho completo, com a Cloudflare e o failover do site, está no [README do DelBicos/docs](https://github.com/DelBicos/docs#-ambientes-e-infraestrutura).

Os recursos do Azure da API estão descritos como código, em Bicep, na pasta [`infra/`](infra/): o plano e os dois App Services (produção e homologação), o PostgreSQL com os bancos `delbicos` e `delbicos_stag`, o Cosmos DB (MongoDB) e o Speech. Segredos e variáveis de ambiente ficam fora do arquivo. O [`infra/README.md`](infra/README.md) mostra como conferir com o `what-if` antes de aplicar.

## 🆕 Novidades de 28 a 30/11

- **Assistente para visitantes:** a rota pública `POST /api/chat/bot/guest/message` responde quem não entrou na conta, sem criar sessão. Ela mostra serviços do catálogo e pede login para agendar, consultar, cancelar, reagendar ou abrir chamado. Veja o endpoint abaixo.
- **Chatbot lê a documentação:** dúvidas de uso ("onde vejo meu recibo?") são respondidas com a página certa de [docs.delbicos.com.br](https://docs.delbicos.com.br), lida do índice `/chatbot/index.json` (variável `DOCS_INDEX_URL`, 10 minutos em memória). Vale para visitantes e, sem atrapalhar os fluxos do assistente, para quem está logado.
- **Logo no e-mail:** o e-mail com o código de verificação mostra a logo horizontal do DelBicos.
- **Produção e homologação separadas:** a `stag` publica a homologação e a `main`, a produção. O commit de versão do release leva `[skip ci]` e não dispara deploy.
- **Qualidade:** a cobertura mínima de testes subiu para 85% nas quatro métricas.

## 🛠️ Tecnologies

![CSS3](https://img.shields.io/badge/CSS3-1572B6?style=for-the-badge&logo=css3&logoColor=white) ![HTML5](https://img.shields.io/badge/HTML5-E34F26?style=for-the-badge&logo=html5&logoColor=white) ![Javascript](https://img.shields.io/badge/JavaScript-F7DF1E?style=for-the-badge&logo=javascript&logoColor=black) ![Git](https://img.shields.io/badge/GIT-E44C30?style=for-the-badge&logo=git&logoColor=white) ![Typescript](https://img.shields.io/badge/TypeScript-007ACC?style=for-the-badge&logo=typescript&logoColor=white) ![Swift](https://img.shields.io/badge/swift-F54A2A?style=for-the-badge&logo=swift&logoColor=white) ![Objective-C](https://img.shields.io/badge/OBJECTIVE--C-%233A95E3.svg?style=for-the-badge&logo=apple&logoColor=white) ![Java](https://img.shields.io/badge/java-%23ED8B00.svg?style=for-the-badge&logo=openjdk&logoColor=white) ![Kotlin](https://img.shields.io/badge/Kotlin-0095D5?&style=for-the-badge&logo=kotlin&logoColor=white) ![Express](https://img.shields.io/badge/Express%20js-000000?style=for-the-badge&logo=express&logoColor=white) ![MaterialUI](https://img.shields.io/badge/Material%20UI-007FFF?style=for-the-badge&logo=mui&logoColor=white) ![Node](https://img.shields.io/badge/Node%20js-339933?style=for-the-badge&logo=nodedotjs&logoColor=white) ![Vercel](https://img.shields.io/badge/Vercel-000000?style=for-the-badge&logo=vercel&logoColor=white) ![Postman](https://img.shields.io/badge/Postman-FF6C37?style=for-the-badge&logo=Postman&logoColor=white) ![React](https://img.shields.io/badge/React-20232A?style=for-the-badge&logo=react&logoColor=61DAFB) ![React Native](https://img.shields.io/badge/React_Native-20232A?style=for-the-badge&logo=react&logoColor=61DAFB) ![Zustand](https://img.shields.io/badge/Zustand-007ACC?style=for-the-badge&logo=React&logoColor=white) ![MongoDB](https://img.shields.io/badge/MongoDB-4EA94B?style=for-the-badge&logo=mongodb&logoColor=white) ![Figma](https://img.shields.io/badge/Figma-F24E1E?style=for-the-badge&logo=figma&logoColor=white) ![Penpot](https://img.shields.io/badge/Penpot-000000?style=for-the-badge&logo=penpot&logoColor=white) ![Gimp](https://img.shields.io/badge/gimp-5C5543?style=for-the-badge&logo=gimp&logoColor=white) ![Inkscape](https://img.shields.io/badge/Inkscape-000000?style=for-the-badge&logo=Inkscape&logoColor=white) ![Vscode](https://img.shields.io/badge/Vscode-007ACC?style=for-the-badge&logo=visual-studio-code&logoColor=white) ![Android](https://img.shields.io/badge/Android-3DDC84?style=for-the-badge&logo=android&logoColor=white) ![iOS](https://img.shields.io/badge/iOS-000000?style=for-the-badge&logo=ios&logoColor=white) ![PostgreSQL](https://img.shields.io/badge/PostgreSQL-4169E1?style=for-the-badge&logo=postgresql&logoColor=white) ![Socket.io](https://img.shields.io/badge/Socket.io-010101?style=for-the-badge&logo=socketdotio&logoColor=white) ![Docker](https://img.shields.io/badge/Docker-2496ED?style=for-the-badge&logo=docker&logoColor=white) ![Python](https://img.shields.io/badge/Python-3776AB?style=for-the-badge&logo=python&logoColor=white)

<br>

## 👥 Team

|                        Nome                        | Função                                 |
| :------------------------------------------------: | -------------------------------------- |
|  [Fernando Chibli](https://github.com/fershibli)   | _CTO e Desenvolvedor FullStack_        |
| [Douglas Wenzel](https://github.com/douglaswenzel) | _Scrum Master e Desenvolvedor FullStack_ |
|   [Isabel Maito](https://github.com/isabelmaito)   | _Designer e Desenvolvedora FullStack_  |

## 📝 Estrutura

```
DelBicosBackend
├── server.ts                 # Ambiente, bancos, crons e HTTP + Socket.io
├── src
│  ├── app.ts                 # Express, middlewares e grupos de rota
│  ├── assets                 # Logos do README
│  ├── routes                 # Um arquivo por domínio
│  ├── controllers            # Funções de endpoint
│  ├── services               # Regra de negócio e integração externa
│  ├── models                 # Sequelize e associações
│  ├── middlewares            # Auth, validação, segurança, erro
│  ├── jobs                   # Crons de agendamento
│  ├── realtime               # Socket.io: chat e rastreamento de localização
│  ├── config                 # Banco, ambiente, Stripe, Swagger, e-mail
│  ├── docs                   # Comentários OpenAPI
│  ├── constants
│  ├── errors
│  ├── interfaces
│  ├── templates              # Corpo de e-mail
│  ├── types
│  └── utils
├── migrations                # Sequelize. Toda mudança de schema
├── seeders
├── nlp-service               # Classificador Python
├── docker-compose.yml        # Postgres, Mongo, NLP e a API
├── docker-compose.test.yml   # Postgres descartável dos testes
├── docs                      # Arquitetura e requisitos
├── infra                     # Bicep da API, dos bancos e do Speech no Azure
└── .env.example
```

## Endpoints Usage

### User Management

#### 1. Log in

- **Endpoint**: `/api/user/login`
- **Method**: `POST`
- **Request Body**:

```json
{
  "email": "johndoe@example.com",
  "password": "password123"
}
```

- **Response**:

```json
{
  "message": "Login realizado com sucesso",
  "token": "<jwt>",
  "user": {
    "id": 1,
    "name": "John Doe",
    "email": "johndoe@example.com",
    "phone": "15999999999",
    "admin": false,
    "professional_id": null
  }
}
```

### User Management

#### 2. Get the logged user

- **Endpoint**: `/api/user/me`
- **Method**: `GET`
- **Header**: `Authorization: Bearer <jwt>`
- **Response**:

```json
{
  "user": {
    "id": 1,
    "name": "John Doe",
    "email": "johndoe@example.com",
    "phone": "15999999999",
    "avatar_uri": null,
    "admin": false,
    "professional_id": null
  }
}
```

### User Management

#### 3. Get a user by ID

- **Endpoint**: `/api/user/:id`
- **Method**: `GET`
- **Header**: `Authorization: Bearer <jwt>`
- **Response**:

```json
{
  "id": 2,
  "name": "Jane Doe",
  "avatar_uri": null
}
```

### User Management

#### 4. Update the logged user

- **Endpoint**: `/api/user/me`
- **Method**: `PUT`
- **Header**: `Authorization: Bearer <jwt>`
- **Request Body**:

```json
{
  "name": "John Smith",
  "phone": "15988888888"
}
```

- **Response**:

```json
{
  "id": 1,
  "name": "John Smith",
  "email": "johndoe@example.com",
  "phone": "15988888888"
}
```

### Chatbot

#### 5. Visitor assistant (no login)

- **Endpoint**: `/api/chat/bot/guest/message`
- **Method**: `POST`
- **Auth**: none (limited to 30 messages per minute per IP)
- **Request Body**:

```json
{
  "message": "como funciona o cancelamento?",
  "timezone": "America/Sao_Paulo"
}
```

- **Response**:

```json
{
  "message": "📘 Como cancelar um agendamento\n\n...\n\nPasso a passo completo: https://docs.delbicos.com.br/cliente/cancelar/",
  "state": "VISITANTE",
  "requires_login": false,
  "service_options": []
}
```

`requires_login` pede ao app os botões de entrar e criar conta. `service_options` traz os serviços encontrados, para o app mostrar como respostas rápidas.
