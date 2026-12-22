# NestUp <img align="center" width="30px" src="./readme_assets/house.png"/>


> #### Begin Your Path to find the perfect place to call home           
>
> <img align="center" width="20px" src="./readme_assets/house.png"/>  Fun fact: `"NestUP"` is also a play on "Next Stop!".

- [NestUp ](#nestup-)
  - [Developed with  and](#developed-with--and)
  - [Features](#features)
      - [`Website Overview`](#website-overview)
      - [`SignUp and SignIn function`](#signup-and-signin-function)
    - [For Managers](#for-managers)
      - [`Manage property listings`](#manage-property-listings)
      - [`Add new property`](#add-new-property)
      - [`Check on applications & Tenant management`](#check-on-applications--tenant-management)
    - [For Tenants](#for-tenants)
      - [`Search your ideal home`](#search-your-ideal-home)
      - [`Apply for rental`](#apply-for-rental)
      - [`Track application status`](#track-application-status)
      - [`Check property detail and save favorite`](#check-property-detail-and-save-favorite)
  - [Contact](#contact)

## Developed with <img align="center" width="24px" src="./readme_assets/heart.png"/> and

- Front-End
  - Next.js / Typescript
  - Next Navigation
  - Redux / Redux-Toolkit
  - Tailwind CSS
  - Mapbox
  - React-Hook-Form / Zod
- Back-End
  - PostgreSQL
  - Node.js
  - Express
  - Prisma
- AWS Cloud Service
  - EC2
  - RDS
  - Amplify
  - Cognito
  - S3 Bucket
  - API Gateway
- Other
  - Tool: ESLint / Prettier
  - Version Control: Git / GitHub

## Features

#### `Website Overview`
- Clean and intuitive UI with smooth animations for a seamless experience.
<br/>

![Website Overview](https://ik.imagekit.io/blogwanderword/overview.gif?updatedAt=1742439882407)

#### `SignUp and SignIn function`
- Users can sign up and sign in, choosing to register as a manager or tenant.
<br/>

![SignUp and SignIn function](https://ik.imagekit.io/blogwanderword/signup.gif?updatedAt=1742439103495)

### For Managers

#### `Manage property listings`
- Manage property listings with detailed descriptions and images.
<br/>

![Manage property listings](https://ik.imagekit.io/blogwanderword/property-list.gif?updatedAt=1742440153872)

#### `Add new property`
- Easily add a property with multiple options and upload images.
<br/>

![Add new property](https://ik.imagekit.io/blogwanderword/add-property.gif?updatedAt=1742440139364)

#### `Check on applications & Tenant management`
- Approve or reject tenant applications.
- View and manage tenant details in one place.
<br/>

![Check on applications](https://ik.imagekit.io/blogwanderword/manager-approve-application-ezgif.com-video-to-gif-converter.gif?updatedAt=1742439031300)

---

### For Tenants

#### `Search your ideal home`
Find and explore available properties with filters for price, location, and amenities.
<br/>

![Search your ideal home](https://ik.imagekit.io/blogwanderword/search.gif?updatedAt=1742439110952)
![Search your ideal home](https://ik.imagekit.io/blogwanderword/filter.gif?updatedAt=1742439066178)

#### `Apply for rental`
- Submit rental applications.
<br/>

![Apply for rental](./readme_assets/apply.gif)

#### `Track application status`
- Track application status in real-time.
<br/>

![Track application status](https://ik.imagekit.io/blogwanderword/track-application-status.gif?updatedAt=1742439108094)

#### `Check property detail and save favorite`
- Click the heart icon to save favorite listings and revisit them later.
<br/>

![Save favorite properties](https://ik.imagekit.io/blogwanderword/add-favorite.gif?updatedAt=1742438924389)

## Server Configuration

The Express API (`server/`) reads its settings from `server/.env`. Copy `server/.env.example` to `server/.env` and fill in real values (never commit `.env`).

Authentication uses Amazon Cognito. Every protected route verifies the caller's **ID token** (signature against the user pool's JWKS, issuer, expiry, `token_use` and app client id) using [`aws-jwt-verify`](https://github.com/awslabs/aws-jwt-verify), so the server needs:

| Variable | Description |
| --- | --- |
| `COGNITO_USER_POOL_ID` | Cognito user pool id, e.g. `us-east-1_XXXXXXXXX` (same as the client's `NEXT_PUBLIC_AWS_COGNITO_USER_POOL_ID`) |
| `COGNITO_CLIENT_ID` | Cognito app client id (same as the client's `NEXT_PUBLIC_AWS_COGNITO_USER_POOL_CLIENT_ID`) |
| `CORS_ORIGINS` | Comma-separated browser origins allowed to call the API, e.g. `https://main.xxxx.amplifyapp.com`. Defaults to `http://localhost:3000` when unset. |

Routes that take a `:cognitoId` only accept the caller's own id, and identities (tenant/manager ids, property owner) always come from the verified token, never from the request body.

Run the auth and authorization tests with `cd server && npm test`.

## Contact

Feel free to contact!
<br/>
Weiwei WANG / wutamy77@gmail.com

