# Expo Go e build Android

- As quatro orientações são aplicadas por `expo-screen-orientation`, disponível no Expo Go. O suporte final a uma orientação específica ainda depende de `supportsOrientationLockAsync` no aparelho/ROM.
- Cache persistente, SHA-256, imagens, GIFs e MP4 funcionam com módulos oficiais do Expo SDK 54 presentes no Expo Go.
- A descoberta mDNS usa `@inthepocket/react-native-service-discovery`, que depende de código nativo Android (`NsdManager`) não incluído no Expo Go. O import é protegido e sua ausência não derruba o aplicativo. No Expo Go use **Servidor próprio** e informe a URL local.
- Um build Android próprio inclui o módulo por autolinking e oferece descoberta real. Não há rotação CSS como substituição de orientação física.
- O JavaScript de desenvolvimento ainda é entregue pelo Metro no Expo Go. O cache e o manifesto ativo ficam em `Paths.document` e não dependem do servidor de conteúdo, mas um produto instalado e independente do Metro requer o build Android final.
