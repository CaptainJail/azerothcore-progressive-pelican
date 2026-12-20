#!/usr/bin/env node
'use strict';

/*
 * Genera los dos eggs de Pelican:
 *
 *   egg/azerothcore-progressive.json           -> autocompilado (Pelican compila)
 *   egg/azerothcore-progressive-prebuilt.json  -> imagen precompilada (Dockerfile)
 *
 * Uso:
 *   node scripts/build-egg.js
 *   node scripts/build-egg.js --image ghcr.io/usuario/azerothcore:latest
 *   node scripts/build-egg.js --yolk ghcr.io/pelican-eggs/yolks:ubuntu
 */

const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const baseTemplatePath = path.join(root, 'egg', 'egg.template.json');
const prebuiltInstallPath = path.join(root, 'egg', 'install.sh');
const selfbuildTemplatePath = path.join(root, 'egg', 'selfbuild', 'install.template.sh');
const selfbuildInstallPath = path.join(root, 'egg', 'selfbuild', 'install.sh');
const startScriptPath = path.join(root, 'docker', 'start.sh');
const sourcesLockPath = path.join(root, 'docker', 'sources.lock');

const PREBUILT_OUT = path.join(root, 'egg', 'azerothcore-progressive-prebuilt.json');
const SELFBUILD_OUT = path.join(root, 'egg', 'azerothcore-progressive.json');

const DEFAULT_YOLK = 'ghcr.io/pelican-eggs/yolks:ubuntu';
const SELFBUILD_UUID = '158f3a60-8855-4e92-8b05-c9e692ef16da';

function fail(message) {
    console.error(`[build-egg] ERROR: ${message}`);
    process.exit(1);
}

function readText(filePath) {
    return fs.readFileSync(filePath, 'utf8').replace(/\r\n/g, '\n');
}

function ensureTrailingNewline(text) {
    return text.endsWith('\n') ? text : `${text}\n`;
}

const args = process.argv.slice(2);
let prebuiltImage = null;
let yolkImage = DEFAULT_YOLK;

for (let i = 0; i < args.length; i += 1) {
    if (args[i] === '--image') {
        prebuiltImage = args[i + 1];
        i += 1;
        if (!prebuiltImage) fail('--image requiere un valor');
    } else if (args[i] === '--yolk') {
        yolkImage = args[i + 1];
        i += 1;
        if (!yolkImage) fail('--yolk requiere un valor');
    } else if (args[i] === '--help' || args[i] === '-h') {
        console.log('Uso: node scripts/build-egg.js [--image <imagen-precompilada>] [--yolk <imagen-yolk>]');
        process.exit(0);
    } else {
        fail(`Argumento desconocido: ${args[i]}`);
    }
}

let baseTemplate;
try {
    baseTemplate = JSON.parse(readText(baseTemplatePath));
} catch (error) {
    fail(`No se pudo leer ${baseTemplatePath}: ${error.message}`);
}

const prebuiltInstall = ensureTrailingNewline(readText(prebuiltInstallPath));
const selfbuildTemplate = readText(selfbuildTemplatePath);
const startScript = ensureTrailingNewline(readText(startScriptPath));
const sourcesLock = ensureTrailingNewline(readText(sourcesLockPath));

// ---------------------------------------------------------------------------
// Egg con imagen precompilada
// ---------------------------------------------------------------------------
const prebuiltEgg = JSON.parse(JSON.stringify(baseTemplate));
prebuiltEgg.name = `${baseTemplate.name} (imagen precompilada)`;
prebuiltEgg.scripts.installation.script = prebuiltInstall;

if (prebuiltImage) {
    const labels = Object.keys(prebuiltEgg.docker_images || {});
    if (labels.length !== 1) {
        fail('La plantilla debe tener exactamente una imagen en docker_images para usar --image');
    }
    prebuiltEgg.docker_images[labels[0]] = prebuiltImage;
}

// ---------------------------------------------------------------------------
// Egg autocompilado
// ---------------------------------------------------------------------------
const sourcesBlock = [
    "cat > /tmp/sources.lock <<'PELICAN_SOURCES_LOCK_EOF'",
    sourcesLock.trimEnd(),
    'PELICAN_SOURCES_LOCK_EOF',
    '',
].join('\n');

const startScriptBlock = [
    'cat > "${SERVER_DIR}/start.sh" <<\'PELICAN_START_SH_EOF\'',
    startScript.trimEnd(),
    'PELICAN_START_SH_EOF',
    'chmod 755 "${SERVER_DIR}/start.sh"',
    '',
].join('\n');

let selfbuildInstall = selfbuildTemplate;
if (!selfbuildInstall.includes('# @@SOURCES_LOCK_BLOCK@@') || !selfbuildInstall.includes('# @@START_SCRIPT_BLOCK@@')) {
    fail('La plantilla selfbuild no contiene los marcadores de lock/start script');
}
// Se usa una función como reemplazo: el script contiene secuencias como $'
// que String.replace interpretaría como patrones especiales si se pasara una
// cadena de reemplazo normal.
selfbuildInstall = selfbuildInstall
    .replace('# @@SOURCES_LOCK_BLOCK@@', () => sourcesBlock)
    .replace('# @@START_SCRIPT_BLOCK@@', () => startScriptBlock);

if (selfbuildInstall.includes('@@SOURCES_LOCK_BLOCK@@') || selfbuildInstall.includes('@@START_SCRIPT_BLOCK@@')) {
    fail('Quedaron marcadores sin reemplazar en el instalador selfbuild');
}

selfbuildInstall = ensureTrailingNewline(selfbuildInstall);
fs.writeFileSync(selfbuildInstallPath, selfbuildInstall, 'utf8');

const selfbuildEgg = JSON.parse(JSON.stringify(baseTemplate));
selfbuildEgg.uuid = SELFBUILD_UUID;
selfbuildEgg.name = `${baseTemplate.name} (autocompilado)`;
selfbuildEgg.description = `${baseTemplate.name}: servidor WoW 3.3.5a con AzerothCore Playerbot y progresión individual. Pelican descarga el core y los 12 módulos y los compila durante la instalación; no hace falta construir una imagen Docker. Usa el Yolk público ${yolkImage}. Sigue necesitando un MySQL externo con sus 4 bases (el egg intenta crearlas si el usuario tiene permisos).`;
selfbuildEgg.docker_images = {
    'Ubuntu 24.04 (Pelican Yolk)': yolkImage,
};
selfbuildEgg.startup = 'bash /home/container/start.sh';
selfbuildEgg.scripts.installation.container = 'ubuntu:24.04';
selfbuildEgg.scripts.installation.entrypoint = 'bash';
selfbuildEgg.scripts.installation.script = selfbuildInstall;

const existingVars = new Set(selfbuildEgg.variables.map((variable) => variable.env_variable));

if (!existingVars.has('BUILD_JOBS')) {
    selfbuildEgg.variables.push({
        sort: 32,
        name: 'Jobs de compilacion',
        description: 'Paralelismo para compilar AzerothCore durante la instalacion. Valores altos aceleran el build pero consumen mas RAM; 2 es conservador. Si el contenedor de instalacion se queda sin memoria, bajalo a 1.',
        env_variable: 'BUILD_JOBS',
        default_value: '2',
        user_viewable: true,
        user_editable: true,
        rules: 'required|integer|between:1,32',
        field_type: 'text',
    });
}

if (!existingVars.has('INCLUDE_EXTRAS')) {
    selfbuildEgg.variables.push({
        sort: 33,
        name: 'Incluir modulos extra',
        description: '1 = compilar los 10 modulos extra ademas del nucleo (Playerbots + Individual Progression). 0 = compilar solo el nucleo; util si un modulo extra rompe la compilacion. Las variables de los extras no tendran efecto si se excluyen.',
        env_variable: 'INCLUDE_EXTRAS',
        default_value: '1',
        user_viewable: true,
        user_editable: true,
        rules: 'required|in:0,1',
        field_type: 'text',
    });
}

// ---------------------------------------------------------------------------
// Escritura
// ---------------------------------------------------------------------------
fs.writeFileSync(PREBUILT_OUT, `${JSON.stringify(prebuiltEgg, null, 2)}\n`, 'utf8');
fs.writeFileSync(SELFBUILD_OUT, `${JSON.stringify(selfbuildEgg, null, 2)}\n`, 'utf8');

console.log(`[build-egg] Precompilado: ${path.relative(root, PREBUILT_OUT)} (${Object.values(prebuiltEgg.docker_images)[0]})`);
console.log(`[build-egg] Autocompilado: ${path.relative(root, SELFBUILD_OUT)} (${yolkImage})`);
console.log(`[build-egg] Instalador selfbuild: ${path.relative(root, selfbuildInstallPath)} (${Buffer.byteLength(selfbuildInstall)} bytes)`);
console.log(`[build-egg] Variables selfbuild: ${selfbuildEgg.variables.length}`);
