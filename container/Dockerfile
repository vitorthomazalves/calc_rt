# Calculadora oficial da Receita (calculadora-rtc-regime-regular), com a base de produção,
# empacotada em Docker (roda na VPS: ver vps/docker-compose.yml).
#
# Por que não usar a API online da Receita? Ela é o ambiente de homologação ("piloto") e,
# para fatos geradores a partir de 01/11/2026, aplica alíquotas de teste (CBS 11,2%...).
# A base de produção (flyway-pro) aplica as alíquotas de referência oficiais de 2026.

# ---------------------------------------------------------------- build
FROM maven:3.9-eclipse-temurin-25 AS build

# Versão fixa do repositório oficial (v1.7.3, base V0074). Para atualizar, troque o commit.
ARG REPO=https://github.com/ReceitaFederal/calculadora-rtc-regime-regular.git
ARG COMMIT=0d4b073da96db8d015e50736d1552bbc7623224e

RUN apt-get update && apt-get install -y --no-install-recommends git ca-certificates \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /src
RUN git init -q && git remote add origin "$REPO" \
    && git fetch -q --depth 1 origin "$COMMIT" && git checkout -q FETCH_HEAD

# 1) cria a base SQLite de produção a partir dos scripts do Flyway do próprio repositório
# 2) gera o jar da API
# (o mvnw do repositório depende de um jar que não é versionado; usamos o Maven da imagem)
RUN mkdir -p calculadora/db \
    && mvn -B -q flyway:migrate -Dflyway.configFiles=flyway/flyway-pro.conf \
    && mvn -B -q clean package -DskipTests \
    && test -s calculadora/db/calculadora-pro.db

# ---------------------------------------------------------------- execução
FROM eclipse-temurin:25-jre

WORKDIR /app
COPY --from=build /src/target/api-regime-geral.jar app.jar
COPY --from=build /src/calculadora/db/calculadora-pro.db calculadora/db/calculadora-pro.db

# Cache AOT do Java 25: um "ensaio" no build deixa a partida do container bem mais rápida.
# Se o ensaio falhar, a imagem continua funcionando, só parte mais devagar.
RUN java -XX:AOTCacheOutput=app.aot -Dspring.context.exit=onRefresh \
        -Dspring.profiles.active=offline -jar app.jar \
    || (echo "Cache AOT não gerado; seguindo sem ele" && rm -f app.aot)

RUN useradd --system --no-create-home calc && chown -R calc /app
USER calc

ENV SPRING_PROFILES_ACTIVE=offline
EXPOSE 8080
CMD ["sh", "-c", "exec java -XX:MaxRAMPercentage=70 $( [ -f app.aot ] && echo -XX:AOTCache=app.aot ) -jar app.jar"]
