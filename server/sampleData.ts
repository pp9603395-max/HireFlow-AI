import { jsPDF } from 'jspdf';

export const SAMPLE_JOB_DATA = {
  title: '[DEMO] Full-Stack Software Engineer (React & Node.js)',
  company_name: 'Northstar Logistics [DEMO]',
  department: 'Product Engineering',
  location: 'Bengaluru / Hybrid',
  employment_type: 'Full-time',
  experience_min: 2,
  experience_max: 5,
  description:
    'We are hiring a Full-Stack Software Engineer to build and scale customer-facing logistics dashboards, REST APIs, and automated workflow tooling using TypeScript, React, Node.js, and PostgreSQL.',
  responsibilities: [
    'Design and maintain responsive React + TypeScript web interfaces.',
    'Build reliable RESTful APIs in Node.js and Express backed by PostgreSQL.',
    'Write automated tests and participate in peer code reviews.',
    'Collaborate with product managers and designers to ship incremental features.',
  ],
  required_skills: ['TypeScript', 'React', 'Node.js', 'PostgreSQL', 'REST APIs', 'Git'],
  preferred_skills: ['Docker', 'Redis', 'AWS', 'CI/CD'],
  qualifications: [
    'B.Tech / B.E. or B.S. in Computer Science or equivalent practical experience',
    'Strong fundamentals in web performance, security, and SQL schema design',
  ],
  is_sample: true,
};

interface SampleResumeSpec {
  fileName: string;
  lines: string[];
}

const SAMPLE_RESUMES: SampleResumeSpec[] = [
  {
    fileName: 'sample_arjun_mehta_fullstack.pdf',
    lines: [
      'ARJUN MEHTA',
      'Email: arjun.mehta.sample@example.com | Phone: +91 98000 10001 | Bengaluru, India',
      '',
      'PROFESSIONAL SUMMARY',
      'Full-Stack Software Engineer with 4 years of production experience building high-traffic SaaS',
      'dashboards and APIs using TypeScript, React, Node.js, Express, and PostgreSQL.',
      '',
      'TECHNICAL SKILLS',
      'Languages: TypeScript, JavaScript, SQL, HTML, CSS',
      'Frontend: React 18, Next.js, Tailwind CSS, React Query, Recharts',
      'Backend & Data: Node.js, Express, PostgreSQL, Redis, REST APIs, Zod',
      'DevOps & Tools: Docker, AWS (ECS, RDS, S3), Git, GitHub Actions CI/CD',
      '',
      'WORK EXPERIENCE',
      'Senior Software Engineer — FleetPulse Technologies (Jan 2024 - Present, 2 years)',
      '- Architected real-time shipment analytics dashboard in React and TypeScript serving 18,000 weekly users.',
      '- Designed Node.js + PostgreSQL REST APIs reducing p95 latency from 620ms to 190ms using Redis caching.',
      '- Implemented automated CI/CD pipelines with GitHub Actions and Docker container builds.',
      '',
      'Software Engineer — Kora Cloud Systems (Jan 2022 - Dec 2023, 2 years)',
      '- Built customer billing and invoice management workflows using React, Express, and PostgreSQL.',
      '- Partnered with QA and product leads to maintain 84% integration test coverage using Git PR workflows.',
      '',
      'PROJECTS',
      'RouteGrid Planner: Open-source fleet route optimization dashboard using React, TypeScript, Node.js, and PostgreSQL.',
      'DocuHook: Lightweight webhook retry queue built with Express, Redis, and Docker.',
      '',
      'EDUCATION',
      'B.Tech in Computer Science and Engineering — PES University, Bengaluru (2021)',
      '',
      'CERTIFICATIONS',
      'AWS Certified Developer - Associate (2024)',
    ],
  },
  {
    fileName: 'sample_priya_nair_frontend.pdf',
    lines: [
      'PRIYA NAIR',
      'Email: priya.nair.sample@example.com | Phone: +91 98000 10002 | Kochi, India',
      '',
      'PROFESSIONAL SUMMARY',
      'Frontend-focused Software Engineer with 2.5 years of experience crafting accessible React and',
      'TypeScript applications. Growing hands-on experience with Node.js REST APIs and SQL databases.',
      '',
      'TECHNICAL SKILLS',
      'Languages: TypeScript, JavaScript, Python (basics), SQL',
      'Frontend: React, Redux Toolkit, Tailwind CSS, Vite, Jest',
      'Backend & Tools: Node.js, Express (basic), REST APIs, Git, Supabase, Docker (learning)',
      '',
      'WORK EXPERIENCE',
      'Software Engineer (Frontend) — BrightDesk Software (Jun 2024 - Present, 2.5 years)',
      '- Developed modular React + TypeScript ticket triage UI used by 250+ enterprise support teams.',
      '- Integrated REST APIs with optimistic updates and improved Lighthouse accessibility score to 96.',
      '- Collaborated on two internal Node.js endpoints for CSV export and audit log retrieval.',
      '',
      'Software Engineering Intern — Malabar Labs (Jan 2024 - May 2024, 5 months)',
      '- Converted legacy JavaScript dashboard pages into reusable TypeScript React components.',
      '',
      'PROJECTS',
      'ExpenseLens: Personal budgeting web app built with React, TypeScript, Recharts, and SQLite.',
      'TeamBoard: Kanban collaboration board built with React, Node.js, and REST APIs.',
      '',
      'EDUCATION',
      'B.E. in Information Science — Cochin University of Science and Technology (2024)',
    ],
  },
  {
    fileName: 'sample_rohan_kulkarni_backend.pdf',
    lines: [
      'ROHAN KULKARNI',
      'Email: rohan.kulkarni.sample@example.com | Phone: +91 98000 10003 | Pune, India',
      '',
      'PROFESSIONAL SUMMARY',
      'Backend Engineer with 3 years of experience designing scalable APIs and relational schemas in',
      'Node.js, PostgreSQL, and Redis. Comfortable reviewing REST contracts and automating deployments.',
      '',
      'TECHNICAL SKILLS',
      'Languages: TypeScript, JavaScript, Go, SQL',
      'Backend & Data: Node.js, Express, PostgreSQL, Redis, REST APIs, GraphQL',
      'Infrastructure: Docker, AWS (EC2, RDS), Git, GitHub Actions CI/CD, Linux',
      'Frontend: Basic HTML/CSS (minimal React exposure)',
      '',
      'WORK EXPERIENCE',
      'Backend Engineer — LedgerFlow Payments (Aug 2023 - Present, 3 years)',
      '- Built reconciliation REST APIs in Node.js, TypeScript, and PostgreSQL handling 400k daily events.',
      '- Tuned complex PostgreSQL joins and indexing strategies, cutting report query runtime by 60%.',
      '- Containerized microservices using Docker and deployed via AWS ECS with CI/CD checks.',
      '',
      'PROJECTS',
      'QueueWatch: Dead-letter queue monitor API using Node.js, Redis, PostgreSQL, and Docker.',
      '',
      'EDUCATION',
      'B.Tech in Computer Engineering — VIT Pune (2023)',
    ],
  },
  {
    fileName: 'sample_meera_sharma_marketing.pdf',
    lines: [
      'MEERA SHARMA',
      'Email: meera.sharma.sample@example.com | Phone: +91 98000 10004 | Mumbai, India',
      '',
      'PROFESSIONAL SUMMARY',
      'Digital Marketing Manager with 4 years of experience leading B2B demand generation, SEO content',
      'strategy, paid search campaigns, and CRM automation across SaaS companies.',
      '',
      'SKILLS',
      'Marketing: SEO, Google Ads, LinkedIn Ads, HubSpot, Salesforce CRM, Google Analytics 4',
      'Content & Analytics: Copywriting, Email Automation, Excel, Looker Studio, A/B Testing',
      '',
      'WORK EXPERIENCE',
      'Digital Marketing Lead — GrowthBridge B2B (Mar 2023 - Present, 3 years)',
      '- Increased organic qualified leads by 45% year-over-year through technical SEO and landing page tests.',
      '- Managed monthly paid acquisition budget across LinkedIn and Google Ads with attribution tracking.',
      '',
      'Marketing Associate — Zenith Media (Jul 2022 - Feb 2023, 8 months)',
      '- Coordinated webinar campaigns, HubSpot email sequences, and monthly KPI decks.',
      '',
      'EDUCATION',
      'BBA in Marketing — Narsee Monjee Institute of Management Studies (2022)',
      '',
      'CERTIFICATIONS',
      'Google Analytics 4 Certification (2024)',
      'HubSpot Inbound Marketing Certified (2023)',
    ],
  },
];

function createPdfBufferFromLines(lines: string[]): Buffer {
  const doc = new jsPDF({ unit: 'pt', format: 'a4' });
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10.5);

  const marginLeft = 48;
  const maxWidth = 500;
  let cursorY = 56;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line === '') {
      cursorY += 8;
      continue;
    }

    const isHeading = line === line.toUpperCase() && line.length > 3 && !line.includes('@');
    if (i === 0) {
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(15);
    } else if (isHeading) {
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(10.5);
    } else {
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(10);
    }

    const wrapped = doc.splitTextToSize(line, maxWidth) as string[];
    for (const part of wrapped) {
      if (cursorY > 780) {
        doc.addPage();
        cursorY = 56;
      }
      doc.text(part, marginLeft, cursorY);
      cursorY += i === 0 ? 20 : 14;
    }
  }

  const arrayBuffer = doc.output('arraybuffer');
  return Buffer.from(arrayBuffer);
}

export function buildSampleResumeFiles(): Array<{
  fileName: string;
  mimeType: string;
  buffer: Buffer;
}> {
  return SAMPLE_RESUMES.map((spec) => ({
    fileName: spec.fileName,
    mimeType: 'application/pdf',
    buffer: createPdfBufferFromLines(spec.lines),
  }));
}
