#pragma once

// Copie este arquivo para config.h e preencha apenas a cópia local ignorada pelo Git.
#define WIFI_SSID ""
#define WIFI_PASSWORD ""
#define BACKEND_URL "https://seu-backend.example/api/dados"

// Mesmo valor da variável DEVICE_API_KEY configurada no backend.
// Use uma chave exclusiva de telemetria; nunca coloque credenciais administrativas aqui.
#define DEVICE_API_KEY ""

// Certificado PEM da autoridade raiz que assina o certificado HTTPS do seu backend.
// Substitua a string vazia pelo PEM completo, usando uma raw string C++, por exemplo:
// R"PEM(-----BEGIN CERTIFICATE-----
// ...certificado raiz obtido de uma fonte confiável...
// -----END CERTIFICATE-----
// )PEM"
// Vazio bloqueia envio HTTPS. Não desative a validação de certificados.
static const char API_ROOT_CA[] = "";

// Somente para uma rede local de testes: habilite explicitamente e use URL http://.
// HTTP expõe a chave na rede. Em produção mantenha false e use HTTPS com a CA correta.
#define ALLOW_INSECURE_HTTP false
