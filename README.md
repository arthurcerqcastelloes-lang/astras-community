# A.S.T.R.A.S. Community

Assistente em português brasileiro para Windows x64. O aplicativo reúne conversa com provedores locais ou remotos, automações por voz, permissões por pasta, acompanhamento de janelas e um editor multimídia. O Creative Studio organiza clipes, narração e legendas, grava janelas autorizadas e exporta vídeos com FFmpeg.

A edição pública usa o Guardião gerado pelo roteiro Blender do projeto. Cada pessoa importa as próprias gravações e modelos de voz. Esta edição tem identificação e diretório de instalação próprios.

## Instalação e remoção

Encontre as versões publicadas na seção Releases deste repositório. Confira a [política de assinatura](#code-signing-policy) e o resumo SHA-256 da versão. O instalador usa a conta atual do Windows. Para desinstalar, saia do aplicativo na bandeja e use Configurações → Aplicativos → Aplicativos instalados. Os projetos pessoais ficam na pasta de dados do aplicativo.

## Desenvolvimento

Use Node.js 24, npm e Windows x64. No diretório do projeto, execute os comandos abaixo.

```powershell
npm ci
npm test
npm run build
npm start
```

Execute `npm run package:win -- --installer-only` para gerar o instalador NSIS em `release`. O pacote opcional de FFmpeg x64 vem do npm e o empacotador verifica o SHA-256 registrado em resources/ffmpeg/BUILDINFO.json. O campo private do package.json impede a publicação acidental no registro npm.

Em Configurações → Inteligência artificial, escolha um provedor. Para conversa local use o Ollama com um modelo instalado. Em Permissões, revise as ações e os diretórios autorizados. Ctrl+Shift+F12 aciona a interrupção de emergência. Revise ações já iniciadas em aplicativos externos.

Para recriar o Guardião, salve um arquivo JSON contendo `{"motion":"transform"}` em uma pasta de trabalho vazia. Execute Blender 4.3 com `blender -b --factory-startup --python-exit-code 1 -P resources/studio/forge.py -- CAMINHO_ABSOLUTO_DO_JSON`. O script grava os modelos e a prévia ao lado do JSON. Os arquivos guardian.glb e preview.png dão origem a renderer/assets/mascot.glb e renderer/assets/mascot-poster.png.

## Code signing policy

A edição inicial é distribuída sem assinatura Authenticode. A aprovação da SignPath Foundation está pendente de solicitação. A conta mantenedora é [arthurcerqcastelloes-lang](https://github.com/arthurcerqcastelloes-lang). O mantenedor revisa alterações, controla as versões e aprova os pedidos de assinatura. Antes de habilitar assinatura, todos os participantes com acesso ao processo devem ativar autenticação multifator. Somente versões rastreáveis ao código revisado e aos scripts públicos do projeto podem ser submetidas. As dependências de terceiros preservam suas licenças e autoria. Consulte a [política de privacidade](PRIVACY.md).

## Licença

O código e os recursos originais desta edição são distribuídos sob a [GPL versão 3 ou posterior](LICENSE). As dependências mantêm suas respectivas licenças. Consulte package-lock.json para as versões e a identificação das dependências. A licença e as informações da compilação do FFmpeg estão em resources/ffmpeg. [Fonte correspondente do FFmpeg](https://ffmpeg.org/releases/ffmpeg-9.0.2.tar.xz).
