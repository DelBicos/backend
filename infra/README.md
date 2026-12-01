# Infraestrutura da API no Azure (Bicep)

`main.bicep` descreve, como código, os recursos do Azure que a API usa. Ele foi escrito a partir da configuração real do resource group `rg-delbicos` em 01/12/2026.

| Recurso | Nome | Para quê |
| --- | --- | --- |
| Plano do App Service (Linux, B1) | `ASP-rgdelbicos-9e44` | Roda as duas APIs |
| App Service | `delbicos-api-fer` | API de produção (branch `main`) |
| App Service | `delbicos-api-fer-stag` | API de homologação (branch `stag`) |
| PostgreSQL flexível (B1ms, v16) | `delbicos-pg-fer` | Dados de negócio: bancos `delbicos` e `delbicos_stag` |
| Cosmos DB (MongoDB 4.2, gratuito) | `delbicos-cosmos-fer` | Chat e logs: `delbicos_chat` e `logs_db` |
| Speech (F0) | `delbicos-speech-fer` | Transcrição dos comandos de voz |

As storages do site (`stdelbicosfer` e `stdelbicosferstag`) ficam no `infra/` do repositório do frontend, e a da documentação (`stdelbicosdocs`), no repositório de documentação.

## O que fica de fora, de propósito

- **Variáveis de ambiente e segredos** (App Settings): conexões com bancos, chaves do Stripe e do Speech, SMTP, `ALLOWED_ORIGINS` e outras. Elas são configuradas no App Service. Se este arquivo declarasse `appSettings`, um deploy apagaria as que não estivessem nele.
- **O código da API:** ele é publicado pelo workflow `deploy-azure-backend.yml`, não por este arquivo.

## Como conferir sem mudar nada (what-if)

No Azure Cloud Shell, na pasta do repositório:

```bash
az deployment group what-if -g rg-delbicos -f infra/main.bicep
```

O what-if lista o que um deploy criaria, mudaria ou apagaria, sem aplicar nada. Em 01/12/2026 ele mostrou só campos que o próprio Azure calcula, que um deploy não altera:

- PostgreSQL: `replica` (papel de réplica).
- Cosmos DB: `sqlEndpoint` e `configurationOverrides`.
- App Services: `localMySqlEnabled` e `netFrameworkVersion`, valores padrão que o Azure não devolve na leitura.

Qualquer outra diferença quer dizer que alguém mudou o recurso pelo portal ou que o arquivo precisa ser atualizado.

## Como aplicar

```bash
az deployment group create -g rg-delbicos -f infra/main.bicep
```

O `az` pede a senha do Postgres na hora, sem mostrá-la na tela e sem gravá-la no histórico; ela nunca entra no repositório. Rode sempre o what-if antes.

## Recriar do zero

1. Crie o resource group: `az group create -n rg-delbicos -l chilecentral`.
2. Aplique este arquivo.
3. Configure as variáveis de ambiente das duas APIs no App Service.
4. Rode o workflow de deploy da API.
