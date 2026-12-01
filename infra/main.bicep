// Infraestrutura da API do DelBicos no Azure (resource group rg-delbicos).
//
// Descreve o que existe hoje: plano do App Service, as APIs de produção e de
// homologação, o PostgreSQL, o Cosmos DB (API do MongoDB) e o Speech.
// Variáveis de ambiente e segredos (App Settings) NÃO ficam aqui: eles são
// configurados no App Service, e um deploy deste arquivo não os apaga.
// Como usar: infra/README.md.

targetScope = 'resourceGroup'

@description('Região principal. A assinatura de estudante permite Chile Central.')
param location string = 'chilecentral'

@description('Região do Speech: Chile Central não oferece esse serviço.')
param speechLocation string = 'northcentralus'

@description('Usuário administrador do PostgreSQL.')
param postgresAdminLogin string = 'delbicosadmin'

@description('Senha do administrador do PostgreSQL. Informe só na hora do deploy; nunca no repositório.')
@secure()
param postgresAdminPassword string

@description('Faixas de IP de saída da Render (API reserva) liberadas no firewall do PostgreSQL.')
param renderOutboundRanges array = [
  { name: 'render-oregon-48', start: '74.220.48.0', end: '74.220.48.255' }
  { name: 'render-oregon-56', start: '74.220.56.0', end: '74.220.56.255' }
]

// ---------------------------------------------------------------------------
// App Service: um plano Linux B1 para as duas APIs (produção e homologação).
// ---------------------------------------------------------------------------

resource plan 'Microsoft.Web/serverfarms@2023-12-01' = {
  name: 'ASP-rgdelbicos-9e44'
  location: location
  kind: 'linux'
  sku: {
    name: 'B1'
    tier: 'Basic'
    capacity: 1
  }
  properties: {
    reserved: true // obrigatório para plano Linux
  }
}

// Mesmo código nas duas APIs; muda só o nome e a afinidade de sessão.
var apis = [
  { name: 'delbicos-api-fer', clientAffinity: false } // produção (branch main)
  { name: 'delbicos-api-fer-stag', clientAffinity: true } // homologação (branch stag)
]

resource api 'Microsoft.Web/sites@2023-12-01' = [for app in apis: {
  name: app.name
  location: location
  kind: 'app,linux'
  properties: {
    serverFarmId: plan.id
    httpsOnly: true
    clientAffinityEnabled: app.clientAffinity
  }
}]

// Configuração do runtime. Fica num recurso à parte (sites/config 'web') para o
// what-if comparar com os valores reais; dentro do site ele não os enxerga.
resource apiConfig 'Microsoft.Web/sites/config@2023-12-01' = [for (app, i) in apis: {
  parent: api[i]
  name: 'web'
  properties: {
    linuxFxVersion: 'NODE|22-lts'
    // Aplica as migrations e o catálogo de demonstração antes de subir a API.
    appCommandLine: 'node scripts/bootstrap-database.js && npm start'
    alwaysOn: true
    webSocketsEnabled: true // chat em tempo real (Socket.io)
    minTlsVersion: '1.2'
    ftpsState: 'FtpsOnly'
    http20Enabled: false
  }
}]

// ---------------------------------------------------------------------------
// PostgreSQL: dados de negócio. Um servidor, um banco por ambiente.
// ---------------------------------------------------------------------------

resource postgres 'Microsoft.DBforPostgreSQL/flexibleServers@2024-08-01' = {
  name: 'delbicos-pg-fer'
  location: location
  sku: {
    name: 'Standard_B1ms'
    tier: 'Burstable'
  }
  properties: {
    version: '16'
    administratorLogin: postgresAdminLogin
    administratorLoginPassword: postgresAdminPassword
    availabilityZone: '2'
    storage: {
      storageSizeGB: 32
      autoGrow: 'Disabled'
      tier: 'P4'
      iops: 120
      type: 'Premium_LRS'
    }
    replicationRole: 'Primary'
    dataEncryption: {
      type: 'SystemManaged'
    }
    backup: {
      backupRetentionDays: 7
      geoRedundantBackup: 'Disabled'
    }
    highAvailability: {
      mode: 'Disabled'
    }
    authConfig: {
      activeDirectoryAuth: 'Disabled'
      passwordAuth: 'Enabled'
    }
    network: {
      publicNetworkAccess: 'Enabled'
    }
  }
}

resource databases 'Microsoft.DBforPostgreSQL/flexibleServers/databases@2024-08-01' = [for db in [
  'delbicos' // produção
  'delbicos_stag' // homologação
]: {
  parent: postgres
  name: db
  properties: {
    charset: 'UTF8'
    collation: 'en_US.utf8'
  }
}]

// 0.0.0.0 é a regra especial do Azure: libera os serviços do próprio Azure (as APIs).
resource allowAzure 'Microsoft.DBforPostgreSQL/flexibleServers/firewallRules@2024-08-01' = {
  parent: postgres
  name: 'AllowAllAzureServicesAndResourcesWithinAzureIps_2026-11-8_19-25-13'
  properties: {
    startIpAddress: '0.0.0.0'
    endIpAddress: '0.0.0.0'
  }
}

resource allowRender 'Microsoft.DBforPostgreSQL/flexibleServers/firewallRules@2024-08-01' = [for range in renderOutboundRanges: {
  parent: postgres
  name: range.name
  properties: {
    startIpAddress: range.start
    endIpAddress: range.end
  }
}]

// ---------------------------------------------------------------------------
// Cosmos DB (API do MongoDB 4.2, camada gratuita): chat e logs.
// ---------------------------------------------------------------------------

resource cosmos 'Microsoft.DocumentDB/databaseAccounts@2024-05-15' = {
  name: 'delbicos-cosmos-fer'
  location: location
  kind: 'MongoDB'
  properties: {
    databaseAccountOfferType: 'Standard'
    enableFreeTier: true
    enableAutomaticFailover: true
    defaultIdentity: 'FirstPartyIdentity'
    analyticalStorageConfiguration: {
      schemaType: 'FullFidelity'
    }
    apiProperties: {
      serverVersion: '4.2' // a 7.0 deu problema; a 4.2 é a que funciona
    }
    capabilities: [
      { name: 'EnableMongo' }
    ]
    consistencyPolicy: {
      defaultConsistencyLevel: 'Session'
    }
    locations: [
      {
        locationName: location
        failoverPriority: 0
        isZoneRedundant: false
      }
    ]
    backupPolicy: {
      type: 'Periodic'
    }
    minimalTlsVersion: 'Tls12'
    publicNetworkAccess: 'Enabled'
  }
}

resource mongoDatabases 'Microsoft.DocumentDB/databaseAccounts/mongodbDatabases@2024-05-15' = [for db in [
  'logs_db'
  'delbicos_chat'
]: {
  parent: cosmos
  name: db
  properties: {
    resource: {
      id: db
    }
  }
}]

// ---------------------------------------------------------------------------
// Speech (camada gratuita F0): transcrição dos comandos de voz.
// ---------------------------------------------------------------------------

resource speech 'Microsoft.CognitiveServices/accounts@2023-05-01' = {
  name: 'delbicos-speech-fer'
  location: speechLocation
  kind: 'SpeechServices'
  sku: {
    name: 'F0'
  }
  properties: {
    publicNetworkAccess: 'Enabled'
  }
}

output apiHosts array = [for (app, i) in apis: api[i].properties.defaultHostName]
output postgresHost string = postgres.properties.fullyQualifiedDomainName
