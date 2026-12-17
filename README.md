<div align="center">

<img width="100%" src="https://capsule-render.vercel.app/api?type=waving&color=0:172554,50:EA580C,100:F59E0B&height=260&section=header&text=Ujyalo&fontSize=76&fontColor=ffffff&fontAlignY=36&animation=fadeIn&desc=Illuminate%20Your%20Learning.&descSize=20&descAlignY=58" alt="Ujyalo"/>

<a href="#-about">
  <img src="https://readme-typing-svg.demolab.com?font=Fira+Code&weight=700&size=22&duration=2800&pause=900&color=F59E0B&center=true&vCenter=true&width=760&height=48&lines=Illuminate+Your+Learning.;AI-powered+LMS+%7C+Nx+Monorepo+%7C+Next.js+%7C+NestJS;Course+Discovery+%C2%B7+AI+Assistant+%C2%B7+Real-time+Chat" alt="Typing animation"/>
</a>

<br/>

![Status](https://img.shields.io/badge/status-ready-22C55E?style=for-the-badge)

<br/>

![Nx](https://img.shields.io/badge/Nx-143055?style=flat-square&logo=nx&logoColor=white)
![Next.js](https://img.shields.io/badge/Next.js-000000?style=flat-square&logo=nextdotjs&logoColor=white)
![React](https://img.shields.io/badge/React-20232A?style=flat-square&logo=react&logoColor=61DAFB)
![Tailwind CSS](https://img.shields.io/badge/Tailwind_CSS-06B6D4?style=flat-square&logo=tailwindcss&logoColor=white)
![NestJS](https://img.shields.io/badge/NestJS-E0234E?style=flat-square&logo=nestjs&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-3178C6?style=flat-square&logo=typescript&logoColor=white)
![MongoDB](https://img.shields.io/badge/MongoDB-47A248?style=flat-square&logo=mongodb&logoColor=white)
![Redis](https://img.shields.io/badge/Redis-DC382D?style=flat-square&logo=redis&logoColor=white)
![Qdrant](https://img.shields.io/badge/Qdrant-DC244C?style=flat-square&logo=qdrant&logoColor=white)
![RabbitMQ](https://img.shields.io/badge/RabbitMQ-FF6600?style=flat-square&logo=rabbitmq&logoColor=white)
![Docker](https://img.shields.io/badge/Docker-2496ED?style=flat-square&logo=docker&logoColor=white)
![Cloudinary](https://img.shields.io/badge/Cloudinary-3448C5?style=flat-square&logo=cloudinary&logoColor=white)
![LangChain](https://img.shields.io/badge/LangChain-1C3C3C?style=flat-square&logo=langchain&logoColor=white)
![LangGraph](https://img.shields.io/badge/LangGraph-1C3C3C?style=flat-square)
![WebSockets](https://img.shields.io/badge/WebSockets-real--time-010101?style=flat-square)

<br/>

[About](#-about) · [Features](#-features) · [Tech Stack](#-tech-stack) · [Architecture](#-architecture) · [Project Structure](#-project-structure) · [Getting Started](#-getting-started) · [Roadmap](#-roadmap)

<br/>

<img width="100%" src="https://capsule-render.vercel.app/api?type=rect&color=0:F59E0B,50:EA580C,100:172554&height=3" alt="divider"/>

</div>

> [!NOTE]
> ✅ **Ready.** Ujyalo is ready to use. Check the configuration section below before deploying, since some settings (such as the eSewa test mode and unpaid enrollment) are development-only.

## 📖 About

Ujyalo is a Learning Management System that combines traditional course and learner management with AI-assisted discovery and learning. Students can find courses and instructors using natural language, ask an AI assistant for explanations, and chat directly with their instructors.

The backend consists of eight NestJS applications: a gateway, users, notification, courses, payments, agents, chat, and media. These applications are managed in a single Nx monorepo and communicate through RabbitMQ where appropriate. The gateway also hosts the WebSocket gateway for real-time communication.

## ✨ Features

| Feature | Description | Status |
| --- | --- | --- |
| 🔎 **AI course discovery** | Find relevant courses using natural language | ✅ Ready |
| 🧑‍🏫 **AI instructor discovery** | Match students with instructors by interests and learning needs | ✅ Ready |
| 🤖 **AI learning assistant** | Ask questions and get AI-generated explanations | ✅ Ready |
| 💬 **Student–instructor chat** | Real-time direct messaging over WebSockets | ✅ Ready |
| 🎓 **Management workflows** | Courses, students, tutors, and certificates | ✅ Ready |
| 🧩 **Microservice backend** | Message-driven services communicating via RabbitMQ | ✅ Ready |

## 🧰 Tech Stack

| Layer | Technologies |
| --- | --- |
| **Monorepo** | Nx, npm |
| **Frontend** | Next.js, React, Tailwind CSS |
| **Backend** | NestJS, TypeScript |
| **Database** | MongoDB with Mongoose, Redis (sessions and caching) |
| **Vector Database** | Qdrant |
| **Messaging** | RabbitMQ |
| **Real-time** | WebSockets |
| **AI** | LLMs, LangChain, LangGraph |
| **Media** | Cloudinary |
| **Infrastructure** | Docker, Docker Compose |

## 🏗️ Architecture

```mermaid
flowchart LR
    Client["Next.js Frontend"]

    subgraph GatewayApp["Gateway Application"]
        Gateway["NestJS API Gateway"]
        WS["WebSocket Gateway"]
        Gateway <--> WS
    end

    subgraph Services["NestJS Microservices"]
        Users["Users Service"]
        Courses["Courses Service"]
        Payments["Payments Service"]
        Notification["Notification Service"]
        Agents["Agents Service"]
        Chat["Chat Service"]
        Media["Media Service"]
    end

    subgraph AIStack["AI Layer"]
        LC["LangChain"]
        LG["LangGraph"]
        LLM["LLMs"]
    end

    Mongo[("MongoDB")]
    Redis[("Redis")]
    Qdrant[("Qdrant")]
    MQ{{"RabbitMQ"}}
    Cloud["Cloudinary"]

    Client -->|"HTTP"| Gateway
    Client <-->|"WebSockets"| WS

    Gateway --> Redis
    Gateway <--> MQ

    MQ <--> Users
    MQ <--> Courses
    MQ <--> Payments
    MQ <--> Notification
    MQ <--> Agents
    MQ <--> Chat
    MQ <--> Media

    Users --> Mongo
    Courses --> Mongo
    Payments --> Mongo
    Chat --> Mongo

    Media --> Cloud

    Agents --> LC
    Agents --> Qdrant
    LC --> LG
    LG --> LLM
    LG -->|"Tool calls"| MQ
```

## 📁 Project Structure

```text
ujyalo/
├── apps/
│   ├── web/                 # Next.js frontend
│   └── api/
│       ├── gateway/         # HTTP API and WebSocket gateway
│       ├── users/           # User management and authentication
│       ├── notification/    # Email and notification workflows
│       ├── courses/         # Course management
│       ├── payments/        # Payment processing
│       ├── agents/          # AI agents and LangGraph workflows
│       ├── chat/            # Chat service
│       └── media/           # Media uploads and Cloudinary
├── libs/                    # Shared libraries and modules
├── assets/                  # Logo and static README assets
├── nx.json
└── package.json
```

## 🚀 Getting Started

### Prerequisites

- Node.js and npm
- Docker and Docker Compose

### Installation

```bash
git clone [https://github.com/Sujan-Bhandari07/lms.git](https://github.com/Sujan-Bhandari07/lms.git)
cd ujyalo
npm install
```

### Configuration

Create the required environment files for MongoDB, Redis, RabbitMQ, Qdrant, Cloudinary, and your LLM provider as described in the repository's example env files.

For administrator sign-in, add `ADMIN_EMAIL` and `ADMIN_PASSWORD` from `apps/api/users/.env.example` to the users service environment (`apps/api/users/.env`). Use a unique, strong password. These values are read only by the users service; do not add `NEXT_PUBLIC_` prefixes or commit actual credentials. Admin sign-in is disabled when either value is missing.

For development eSewa checkout, configure the payments service with the test credential `ESEWA_SECRET` and `ESEWA_ENV=test`. It uses product code `EPAYTEST`, form endpoint `https://rc-epay.esewa.com.np/api/epay/main/v2/form`, and status endpoint `https://rc.esewa.com.np/api/epay/transaction/status/`; production eSewa settings are intentionally not supported. Never expose `ESEWA_SECRET` to the web app. The gateway exposes authenticated `POST /api/payments/initiate` and `POST /api/payments/verify` routes. The web app uses its configured `/api` rewrite (`NEXT_PUBLIC_BACKEND_URL`) to reach the gateway.

For local development only, unpaid enrollment after a failed eSewa verification is disabled by default. To enable it, set `NODE_ENV=development` and `ALLOW_UNPAID_ENROLLMENT=true` in both the gateway and users service environments. The server still requires a valid payment attempt belonging to the signed-in student, and the users service independently enforces this development-only setting. The payment record keeps its actual status; the enrollment is labeled as a development enrollment. Development enrollments can participate in chat only while this development-only setting is enabled in both services. Never enable this setting in production.

Student–instructor chat runs through the API gateway’s Socket.IO endpoint and the existing chat microservice. The browser reuses the authenticated, HTTP-only `token` cookie; it does not send user IDs or session secrets. Set `WEB_ORIGIN` on the gateway to the comma-separated web origins allowed to connect (for local development, `http://localhost:3000`) and set `NEXT_PUBLIC_CHAT_SOCKET_URL` to the gateway origin when it differs from `NEXT_PUBLIC_BACKEND_URL` (for local development, `http://localhost:8000`; otherwise the client strips the `/api` suffix). Chat contacts are derived from shared saved course enrollments. Development-bypass enrollments qualify only when `NODE_ENV=development` and `ALLOW_UNPAID_ENROLLMENT=true` are configured on both the gateway and users service.

### Run

```bash
# Start infrastructure and services
docker compose up -d

# Serve an individual app with Nx
npx nx serve <app-name>
```

## 🗺️ Roadmap

- [ ] 🔎 AI course discovery
- [ ] 🧑‍🏫 AI instructor discovery
- [ ] 🤖 AI learning assistant
- [x] 💬 Student–instructor real-time chat
- [ ] 🎓 Course, student, tutor, and certificate workflows
- [ ] 🧪 Testing and CI/CD
- [ ] 🚢 Production deployment

## 📄 License

A license has not yet been specified for this project.

---

<div align="center">

<img src="https://readme-typing-svg.demolab.com?font=Fira+Code&weight=500&size=15&duration=3800&pause=1400&color=F59E0B&center=true&vCenter=true&width=520&height=34&lines=Ujyalo+%C2%B7+Illuminate+Your+Learning.;Built+by+Sujan+Bhandari" alt="Footer"/>

<img width="100%" src="https://capsule-render.vercel.app/api?type=waving&color=0:172554,50:EA580C,100:F59E0B&height=120&section=footer" alt="Footer wave"/>

</div>
